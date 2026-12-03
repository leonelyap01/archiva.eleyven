import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash as argonHash, verify as argonVerify } from '@node-rs/argon2';
import { createHash, randomBytes } from 'node:crypto';
import { RequestContextStore } from '../../common/context/request-context';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { loadEnv } from '../../config/env';
import { SettingsService } from '../settings/settings.service';
import { openSecret, sealSecret } from '../integrations/integration-rules';
import { ALL_PERMISSIONS, AuthUser, JwtPayload } from './auth.types';
import { buildOtpAuthUri, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, parseRequiredMfaRoles, verifyTotp } from './mfa';

export type LoginResult =
  | { mfaRequired: true; mfaToken: string }
  | { mfaRequired: false; tokens: TokenPair; user: AuthUser };

export interface TokenPair {
  accessToken: string;
  accessExpiresIn: number;
  refreshToken: string;
  refreshExpiresAt: Date;
}

const ARGON_OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export function hashPassword(plain: string): Promise<string> {
  return argonHash(plain, ARGON_OPTIONS);
}

export function assertPasswordPolicy(plain: string): void {
  if (plain.length < 10 || !/[A-Za-z]/.test(plain) || !/\d/.test(plain)) {
    throw new BadRequestException({
      error: 'WEAK_PASSWORD',
      message: 'Le mot de passe doit contenir au moins 10 caractères, une lettre et un chiffre',
    });
  }
}

/** Le jeton de rafraîchissement porte le code du cabinet : `<slug>~<aléa>`. */
export function tenantOfRefreshToken(raw: string): string | undefined {
  const i = raw.indexOf('~');
  return i > 0 ? raw.slice(0, i) : undefined;
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

@Injectable()
export class AuthService {
  private readonly env = loadEnv();
  /** Cache court des utilisateurs authentifiés, par session (limite les lectures BD par requête). */
  private readonly cache = new Map<string, { user: AuthUser; expires: number }>();
  private static readonly CACHE_TTL_MS = 20_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly events: EventLogService,
    private readonly settings: SettingsService,
    private readonly tenants: TenantRegistry,
  ) {}

  /** Clé de cache : une session n'a de sens que dans la base de son cabinet. */
  private cacheKey(sessionId: string): string {
    return `${currentTenant().dbName}:${sessionId}`;
  }

  private mfaKey(): string {
    return this.env.DATA_ENCRYPTION_KEY || this.env.JWT_ACCESS_SECRET;
  }

  async login(tenantSlug: string | undefined, email: string, password: string, mfaCode?: string): Promise<LoginResult> {
    // Un cabinet expiré reste consultable (lecture seule) ; suspendu / en attente : connexion refusée.
    const { tenant } = await this.tenants.resolve(tenantSlug, { allowExpired: true });
    RequestContextStore.assign({ tenant });
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase().trim() } });
    const invalid = new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Identifiants incorrects' });
    // Les comptes de service (intégrations) n'ont pas de connexion interactive.
    if (!user || user.deactivatedAt || user.serviceAccount) {
      await this.events.appendNow({
        eventType: EventTypes.AUTH_LOGIN_FAILED,
        entityType: 'USER',
        entityId: user?.id ?? '00000000-0000-0000-0000-000000000000',
        actorId: null,
        newState: { email: email.toLowerCase().trim(), reason: user ? 'DEACTIVATED' : 'UNKNOWN_USER' },
      });
      throw invalid;
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException(
        { error: 'ACCOUNT_LOCKED', message: 'Compte temporairement verrouillé', lockedUntil: user.lockedUntil },
        HttpStatus.LOCKED,
      );
    }

    const ok = await argonVerify(user.passwordHash, password).catch(() => false);
    if (!ok) {
      await this.recordFailedAttempt(user.id, user.failedLogins, EventTypes.AUTH_LOGIN_FAILED);
      throw invalid;
    }

    // SEC-01 : double authentification TOTP active → défi MFA obligatoire avant émission de session.
    if (user.mfaEnabled && user.mfaSecretEnc) {
      if (!mfaCode) {
        const mfaToken = await this.jwt.signAsync({ sub: user.id, tid: tenant.slug, purpose: 'mfa' }, { expiresIn: 300 });
        return { mfaRequired: true, mfaToken };
      }
      await this.consumeMfaCode(user, mfaCode);
    }

    return this.completeLogin(user.id);
  }

  async verifyMfaLogin(mfaToken: string, code: string): Promise<{ mfaRequired: false; tokens: TokenPair; user: AuthUser }> {
    let payload: { sub?: string; tid?: string; purpose?: string };
    try {
      payload = await this.jwt.verifyAsync(mfaToken);
    } catch {
      throw new UnauthorizedException({ error: 'MFA_TOKEN_EXPIRED', message: 'Délai de saisie expiré : reconnectez-vous' });
    }
    if (payload.purpose !== 'mfa' || !payload.sub || !payload.tid) {
      throw new UnauthorizedException({ error: 'MFA_TOKEN_INVALID', message: 'Jeton MFA invalide' });
    }
    const { tenant } = await this.tenants.resolve(payload.tid, { allowExpired: true });
    RequestContextStore.assign({ tenant });
    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (!user || user.deactivatedAt || !user.mfaEnabled || !user.mfaSecretEnc) {
      throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Session MFA invalide' });
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new HttpException({ error: 'ACCOUNT_LOCKED', message: 'Compte temporairement verrouillé', lockedUntil: user.lockedUntil }, HttpStatus.LOCKED);
    }
    await this.consumeMfaCode(user, code);
    return this.completeLogin(user.id);
  }

  private async recordFailedAttempt(userId: string, currentFailed: number, eventType: typeof EventTypes.AUTH_LOGIN_FAILED | typeof EventTypes.AUTH_MFA_FAILED) {
    const max = await this.settings.getNumber('security.max_failed_logins');
    const lockMinutes = await this.settings.getNumber('security.lock_minutes');
    const failed = currentFailed + 1;
    const locked = failed >= max;
    await this.prisma.user.update({
      where: { id: userId },
      data: { failedLogins: locked ? 0 : failed, lockedUntil: locked ? new Date(Date.now() + lockMinutes * 60_000) : null },
    });
    await this.events.appendNow({
      eventType: locked ? EventTypes.AUTH_LOCKED : eventType,
      entityType: 'USER',
      entityId: userId,
      actorId: userId,
      newState: { failedLogins: failed, locked },
    });
  }

  private async consumeMfaCode(user: { id: string; failedLogins: number; mfaSecretEnc: string | null; mfaRecoveryHashes: string[] }, code: string): Promise<void> {
    const secret = openSecret(user.mfaSecretEnc!, this.mfaKey());
    if (verifyTotp(secret, code)) return;
    const h = hashRecoveryCode(user.id, code);
    const idx = user.mfaRecoveryHashes.indexOf(h);
    if (idx >= 0) {
      const remaining = user.mfaRecoveryHashes.filter((_, i) => i !== idx);
      await this.prisma.user.update({ where: { id: user.id }, data: { mfaRecoveryHashes: remaining } });
      await this.events.appendNow({
        eventType: EventTypes.AUTH_MFA_RECOVERY_USED,
        entityType: 'USER',
        entityId: user.id,
        actorId: user.id,
        newState: { remaining: remaining.length },
      });
      return;
    }
    await this.recordFailedAttempt(user.id, user.failedLogins, EventTypes.AUTH_MFA_FAILED);
    throw new UnauthorizedException({ error: 'INVALID_MFA_CODE', message: 'Code de vérification invalide' });
  }

  private async completeLogin(userId: string): Promise<{ mfaRequired: false; tokens: TokenPair; user: AuthUser }> {
    const tokens = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() } });
      const pair = await this.issueSession(tx, userId);
      RequestContextStore.assign({ actorId: userId, sessionId: pair.sessionId });
      await this.events.append(tx, { eventType: EventTypes.AUTH_LOGIN_SUCCESS, entityType: 'USER', entityId: userId, actorId: userId });
      return pair;
    });
    const authUser = await this.loadAuthUser(userId, tokens.sessionId);
    if (!authUser) throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Identifiants incorrects' });
    return { mfaRequired: false, tokens, user: authUser };
  }

  // --- Gestion MFA du compte (SEC-01) -----------------------------------------------------------

  async mfaStatus(user: AuthUser) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { mfaEnabled: true, mfaEnabledAt: true, mfaRecoveryHashes: true } });
    const requiredRoles = parseRequiredMfaRoles(await this.settings.get('security.mfa_required_roles'));
    const required = user.roles.some((r) => requiredRoles.includes(r));
    return { enabled: row.mfaEnabled, enabledAt: row.mfaEnabledAt, recoveryRemaining: row.mfaRecoveryHashes.length, required };
  }

  async setupMfa(user: AuthUser) {
    const secret = generateTotpSecret();
    const otpauthUrl = buildOtpAuthUri(secret, user.email, `ARCHIVA (${currentTenant().slug})`);
    const setupToken = await this.jwt.signAsync({ sub: user.id, tid: currentTenant().slug, purpose: 'mfa-setup', enc: sealSecret(secret, this.mfaKey()) }, { expiresIn: 600 });
    return { secret, otpauthUrl, setupToken };
  }

  async enableMfa(user: AuthUser, setupToken: string, code: string, currentPassword: string) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await argonVerify(row.passwordHash, currentPassword).catch(() => false))) {
      throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Mot de passe actuel incorrect' });
    }
    let payload: { sub?: string; tid?: string; purpose?: string; enc?: string };
    try {
      payload = await this.jwt.verifyAsync(setupToken);
    } catch {
      throw new BadRequestException({ error: 'MFA_SETUP_EXPIRED', message: 'Configuration expirée : générez un nouveau QR code' });
    }
    if (payload.purpose !== 'mfa-setup' || payload.sub !== user.id || payload.tid !== currentTenant().slug || !payload.enc) {
      throw new BadRequestException({ error: 'MFA_SETUP_INVALID', message: 'Jeton d’enrôlement invalide' });
    }
    const secret = openSecret(payload.enc, this.mfaKey());
    if (!verifyTotp(secret, code)) {
      throw new BadRequestException({ error: 'INVALID_MFA_CODE', message: 'Le code saisi ne correspond pas à la clé : vérifiez l’heure de votre téléphone' });
    }
    const recoveryCodes = generateRecoveryCodes(8);
    const recoveryHashes = recoveryCodes.map((c) => hashRecoveryCode(user.id, c));
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { mfaEnabled: true, mfaSecretEnc: payload.enc, mfaRecoveryHashes: recoveryHashes, mfaEnabledAt: new Date() },
      });
      await this.events.append(tx, { eventType: EventTypes.AUTH_MFA_ENABLED, entityType: 'USER', entityId: user.id });
    });
    this.invalidateUser(user.id);
    return { enabled: true, recoveryCodes };
  }

  async disableMfa(user: AuthUser, currentPassword: string, code: string) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await argonVerify(row.passwordHash, currentPassword).catch(() => false))) {
      throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Mot de passe actuel incorrect' });
    }
    if (!row.mfaEnabled || !row.mfaSecretEnc) throw new BadRequestException({ error: 'MFA_NOT_ENABLED', message: 'La double authentification n’est pas activée' });
    const requiredRoles = parseRequiredMfaRoles(await this.settings.get('security.mfa_required_roles'));
    if (user.roles.some((r) => requiredRoles.includes(r))) {
      throw new BadRequestException({ error: 'MFA_REQUIRED_BY_POLICY', message: 'La politique de sécurité du cabinet impose la double authentification pour votre rôle' });
    }
    const secret = openSecret(row.mfaSecretEnc, this.mfaKey());
    const okTotp = verifyTotp(secret, code);
    const okRecovery = row.mfaRecoveryHashes.includes(hashRecoveryCode(user.id, code));
    if (!okTotp && !okRecovery) throw new UnauthorizedException({ error: 'INVALID_MFA_CODE', message: 'Code de vérification incorrect' });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaRecoveryHashes: [], mfaEnabledAt: null } });
      await this.events.append(tx, { eventType: EventTypes.AUTH_MFA_DISABLED, entityType: 'USER', entityId: user.id });
    });
    this.invalidateUser(user.id);
    return { enabled: false };
  }

  async regenerateRecoveryCodes(user: AuthUser, currentPassword: string, code: string) {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (!(await argonVerify(row.passwordHash, currentPassword).catch(() => false))) {
      throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Mot de passe actuel incorrect' });
    }
    if (!row.mfaEnabled || !row.mfaSecretEnc) throw new BadRequestException({ error: 'MFA_NOT_ENABLED', message: 'La double authentification n’est pas activée' });
    if (!verifyTotp(openSecret(row.mfaSecretEnc, this.mfaKey()), code)) {
      throw new UnauthorizedException({ error: 'INVALID_MFA_CODE', message: 'Code TOTP incorrect' });
    }
    const recoveryCodes = generateRecoveryCodes(8);
    await this.prisma.user.update({ where: { id: user.id }, data: { mfaRecoveryHashes: recoveryCodes.map((c) => hashRecoveryCode(user.id, c)) } });
    return { recoveryCodes };
  }

  /** Réinitialisation MFA par un administrateur (perte d'appareil) : révoque les sessions et journalise. */
  async adminResetMfa(actor: AuthUser, targetUserId: string, reason: string) {
    const target = await this.prisma.user.findUnique({ where: { id: targetUserId }, select: { id: true, email: true, mfaEnabled: true } });
    if (!target) throw new BadRequestException({ error: 'USER_NOT_FOUND', message: 'Utilisateur introuvable' });
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: targetUserId }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaRecoveryHashes: [], mfaEnabledAt: null } });
      await tx.session.updateMany({ where: { userId: targetUserId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.AUTH_MFA_RESET, entityType: 'USER', entityId: targetUserId, reason: reason.trim(), newState: { resetBy: actor.id } });
    });
    this.invalidateUser(targetUserId);
    return { reset: true };
  }

  async refresh(rawToken: string | undefined): Promise<TokenPair> {
    if (!rawToken) throw new UnauthorizedException({ error: 'NO_REFRESH_TOKEN', message: 'Jeton de rafraîchissement absent' });
    const slug = tenantOfRefreshToken(rawToken);
    if (!slug) throw new UnauthorizedException({ error: 'REFRESH_INVALID', message: 'Session expirée ou révoquée' });
    const hint = RequestContextStore.get()?.tenantHint;
    if (hint && hint !== slug) throw new UnauthorizedException({ error: 'TENANT_MISMATCH', message: 'Session ouverte sur un autre cabinet' });
    const { tenant } = await this.tenants.resolve(slug, { allowExpired: true });
    RequestContextStore.assign({ tenant });
    const session = await this.prisma.session.findUnique({ where: { refreshTokenHash: sha256(rawToken) } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw new UnauthorizedException({ error: 'REFRESH_INVALID', message: 'Session expirée ou révoquée' });
    }
    const user = await this.prisma.user.findUnique({ where: { id: session.userId } });
    if (!user || user.deactivatedAt) throw new UnauthorizedException({ error: 'REFRESH_INVALID', message: 'Compte inactif' });

    // Rotation du jeton de rafraîchissement, session conservée (identifiant stable pour l'audit).
    const refreshToken = this.newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86_400_000);
    await this.prisma.session.update({
      where: { id: session.id },
      data: { refreshTokenHash: sha256(refreshToken), lastUsedAt: new Date(), expiresAt: refreshExpiresAt },
    });
    RequestContextStore.assign({ actorId: user.id, sessionId: session.id });
    await this.events.appendNow({ eventType: EventTypes.AUTH_REFRESH, entityType: 'SESSION', entityId: session.id, actorId: user.id });
    this.cache.delete(this.cacheKey(session.id));
    const accessToken = await this.signAccess({ sub: user.id, sid: session.id, tid: tenant.slug });
    return { accessToken, accessExpiresIn: this.env.JWT_ACCESS_TTL, refreshToken, refreshExpiresAt };
  }

  async logout(user: AuthUser): Promise<void> {
    await this.prisma.session.updateMany({
      where: { id: user.sessionId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    this.cache.delete(this.cacheKey(user.sessionId));
    await this.events.appendNow({ eventType: EventTypes.AUTH_LOGOUT, entityType: 'SESSION', entityId: user.sessionId });
  }

  async changePassword(user: AuthUser, currentPassword: string, newPassword: string): Promise<void> {
    const row = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    const ok = await argonVerify(row.passwordHash, currentPassword).catch(() => false);
    if (!ok) throw new UnauthorizedException({ error: 'BAD_CREDENTIALS', message: 'Mot de passe actuel incorrect' });
    assertPasswordPolicy(newPassword);
    if (newPassword === currentPassword) {
      throw new BadRequestException({ error: 'SAME_PASSWORD', message: 'Le nouveau mot de passe doit être différent' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { passwordHash: await hashPassword(newPassword), mustChangePassword: false },
      });
      // Révoque les autres sessions : seule la session courante survit.
      await tx.session.updateMany({
        where: { userId: user.id, id: { not: user.sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await this.events.append(tx, { eventType: EventTypes.AUTH_PASSWORD_CHANGED, entityType: 'USER', entityId: user.id });
    });
    this.cache.clear();
  }

  /** Charge l'utilisateur, ses rôles et permissions, en vérifiant que la session est active. */
  async loadAuthUser(userId: string, sessionId: string): Promise<AuthUser | null> {
    const key = this.cacheKey(sessionId);
    const hit = this.cache.get(key);
    if (hit && hit.expires > Date.now() && hit.user.id === userId) return hit.user;

    const session = await this.prisma.session.findUnique({ where: { id: sessionId } });
    if (!session || session.userId !== userId || session.revokedAt || session.expiresAt < new Date()) return null;

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { roles: { include: { role: { include: { permissions: true } } } } },
    });
    if (!user || user.deactivatedAt) return null;

    const roles = user.roles.map((r) => r.role.code);
    const permissions = new Set<string>();
    for (const ur of user.roles) {
      if (ur.role.code === 'ADMIN') permissions.add(ALL_PERMISSIONS);
      for (const p of ur.role.permissions) permissions.add(p.permissionCode);
    }
    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      hierarchyLevel: user.hierarchyLevel,
      orgUnitId: user.orgUnitId,
      branchId: user.branchId,
      managerId: user.managerId,
      roles,
      permissions: [...permissions],
      sessionId,
      mustChangePassword: user.mustChangePassword,
      mfaEnabled: user.mfaEnabled,
      tenant: currentTenant().slug,
    };
    this.cache.set(key, { user: authUser, expires: Date.now() + AuthService.CACHE_TTL_MS });
    return authUser;
  }

  invalidateUser(userId: string): void {
    const tenant = currentTenant().slug;
    for (const [key, entry] of this.cache) if (entry.user.id === userId && entry.user.tenant === tenant) this.cache.delete(key);
  }

  /** À appeler lorsqu'un rôle change : les permissions de tous les connectés sont rechargées. */
  invalidateAll(): void {
    this.cache.clear();
  }

  private async issueSession(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    userId: string,
  ): Promise<TokenPair & { sessionId: string }> {
    const ctx = RequestContextStore.get();
    const refreshToken = this.newRefreshToken();
    const refreshExpiresAt = new Date(Date.now() + this.env.REFRESH_TTL_DAYS * 86_400_000);
    const session = await tx.session.create({
      data: {
        userId,
        refreshTokenHash: sha256(refreshToken),
        ip: ctx?.ip,
        userAgent: ctx?.userAgent,
        expiresAt: refreshExpiresAt,
      },
    });
    const accessToken = await this.signAccess({ sub: userId, sid: session.id, tid: currentTenant().slug });
    return { accessToken, accessExpiresIn: this.env.JWT_ACCESS_TTL, refreshToken, refreshExpiresAt, sessionId: session.id };
  }

  private newRefreshToken(): string {
    return `${currentTenant().slug}~${randomBytes(48).toString('base64url')}`;
  }

  private signAccess(payload: JwtPayload): Promise<string> {
    return this.jwt.signAsync(payload, { expiresIn: this.env.JWT_ACCESS_TTL });
  }
}
