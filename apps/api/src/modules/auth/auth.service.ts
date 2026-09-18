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
import { ALL_PERMISSIONS, AuthUser, JwtPayload } from './auth.types';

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

  async login(tenantSlug: string | undefined, email: string, password: string): Promise<{ tokens: TokenPair; user: AuthUser }> {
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
      const max = await this.settings.getNumber('security.max_failed_logins');
      const lockMinutes = await this.settings.getNumber('security.lock_minutes');
      const failed = user.failedLogins + 1;
      const locked = failed >= max;
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          failedLogins: locked ? 0 : failed,
          lockedUntil: locked ? new Date(Date.now() + lockMinutes * 60_000) : null,
        },
      });
      await this.events.appendNow({
        eventType: locked ? EventTypes.AUTH_LOCKED : EventTypes.AUTH_LOGIN_FAILED,
        entityType: 'USER',
        entityId: user.id,
        actorId: user.id,
        newState: { failedLogins: failed, locked },
      });
      throw invalid;
    }

    const tokens = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() },
      });
      const pair = await this.issueSession(tx, user.id);
      RequestContextStore.assign({ actorId: user.id, sessionId: pair.sessionId });
      await this.events.append(tx, {
        eventType: EventTypes.AUTH_LOGIN_SUCCESS,
        entityType: 'USER',
        entityId: user.id,
        actorId: user.id,
      });
      return pair;
    });

    const authUser = await this.loadAuthUser(user.id, tokens.sessionId);
    if (!authUser) throw invalid;
    return { tokens, user: authUser };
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
