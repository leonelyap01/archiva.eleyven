import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { PhysicalFileStatus, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { currentTenant } from '../../common/tenancy/tenant-context';
import { paged, Pagination, skipTake } from '../../common/validation/zod';
import { appUrl, loadEnv } from '../../config/env';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { DAY_MS, Location, loanReminderAction, locationLabel, normalizePhysicalCode, physicalCode, PHYSICAL_STATUS_LABELS } from './registry-rules';

export interface PhysicalFileInput extends Location {
  label: string;
  notes?: string | null;
}

export interface LendInput {
  borrowerId?: string | null;
  borrowerName?: string | null;
  purpose?: string | null;
  dueAt?: Date | null;
}

const loanInclude = {
  borrower: { select: userPublicSelect },
  lentBy: { select: userPublicSelect },
  returnedBy: { select: userPublicSelect },
} satisfies Prisma.PhysicalLoanInclude;

const fileInclude = {
  dossier: { select: { id: true, reference: true, title: true } },
  createdBy: { select: userPublicSelect },
  loans: { orderBy: { lentAt: 'desc' }, take: 20, include: loanInclude },
} satisfies Prisma.PhysicalFileInclude;

type FileRow = Prisma.PhysicalFileGetPayload<{ include: typeof fileInclude }>;

/**
 * Originaux papier (CDC ARCHIVA v2.2 §9.5) : chemise étiquetée par QR code, emplacement physique,
 * registre de prêt avec relance puis escalade (EF-PH-01 à 03). Chaque mouvement est journalisé.
 */
@Injectable()
export class OriginalsService implements OnModuleInit {
  private readonly logger = new Logger('Originaux');
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    const job = new CronJob('0 30 7 * * *', () => void this.remindAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('original-loan-reminders', job);
    job.start();
  }

  /** Registre global des originaux, limité aux dossiers du périmètre. */
  async list(user: AuthUser, q: Pagination & { q?: string; status?: PhysicalFileStatus; overdue?: boolean; dossierId?: string }) {
    const scope = await this.scope.forUser(user);
    const now = new Date();
    const where: Prisma.PhysicalFileWhereInput = {
      dossier: this.scope.dossierWhere(scope, user),
      ...(q.dossierId ? { dossierId: q.dossierId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.overdue ? { loans: { some: { returnedAt: null, dueAt: { lt: now } } } } : {}),
      ...(q.q
        ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { label: { contains: q.q, mode: 'insensitive' } }, { box: { contains: q.q, mode: 'insensitive' } }, { dossier: { reference: { contains: q.q, mode: 'insensitive' } } }, { dossier: { title: { contains: q.q, mode: 'insensitive' } } }] }
        : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.physicalFile.findMany({ where, include: fileInclude, orderBy: [{ dossier: { reference: 'desc' } }, { code: 'asc' }], ...skipTake(q) }),
      this.prisma.physicalFile.count({ where }),
    ]);
    return paged(rows.map((r) => this.serialize(r, now)), total, q);
  }

  async forDossier(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.physicalFile.findMany({ where: { dossierId }, include: fileInclude, orderBy: { code: 'asc' } });
    return rows.map((r) => this.serialize(r));
  }

  /** Originaux que l'utilisateur détient actuellement. */
  async mine(user: AuthUser) {
    const rows = await this.prisma.physicalFile.findMany({ where: { loans: { some: { returnedAt: null, borrowerId: user.id } } }, include: fileInclude, orderBy: { code: 'asc' } });
    return rows.map((r) => this.serialize(r));
  }

  async get(user: AuthUser, id: string) {
    return this.serialize(await this.load(user, id));
  }

  /** Lecture du QR code (EF-PH-03) : accepte le code seul ou l'URL complète de l'étiquette. */
  async byCode(user: AuthUser, raw: string) {
    const code = normalizePhysicalCode(raw);
    const f = code ? await this.prisma.physicalFile.findUnique({ where: { code }, select: { id: true } }) : null;
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Aucune chemise ne porte ce code' });
    return this.get(user, f.id);
  }

  async create(user: AuthUser, dossierId: string, input: PhysicalFileInput) {
    await this.scope.assertDossierAccess(user, dossierId);
    const id = await this.prisma.$transaction(async (tx) => {
      const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
        INSERT INTO reference_sequences ("key", "lastValue") VALUES ('ORIGINAL', 1)
        ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
        RETURNING "lastValue"`;
      const f = await tx.physicalFile.create({
        data: { code: physicalCode(seq.lastValue), dossierId, label: input.label.trim(), room: input.room ?? null, cabinet: input.cabinet ?? null, shelf: input.shelf ?? null, box: input.box ?? null, notes: input.notes ?? null, createdById: user.id },
      });
      await this.events.append(tx, { eventType: EventTypes.PHYSICAL_FILE_CREATED, entityType: 'PHYSICAL_FILE', entityId: f.id, dossierId, newState: { code: f.code, label: f.label, location: locationLabel(f) } });
      return f.id;
    });
    return this.get(user, id);
  }

  /** Libellé, notes ou rangement. Un déplacement n'est possible que pour une chemise en place. */
  async update(user: AuthUser, id: string, input: Partial<PhysicalFileInput>) {
    const f = await this.load(user, id);
    const moved = (['room', 'cabinet', 'shelf', 'box'] as const).some((k) => input[k] !== undefined && (input[k] ?? null) !== f[k]);
    if (moved && f.status !== 'EN_PLACE') throw new ConflictException({ error: 'FILE_NOT_IN_PLACE', message: 'La chemise est sortie : son nouvel emplacement est saisi à son retour' });
    await this.prisma.$transaction(async (tx) => {
      const u = await tx.physicalFile.update({ where: { id }, data: { label: input.label?.trim() || undefined, notes: input.notes, room: input.room, cabinet: input.cabinet, shelf: input.shelf, box: input.box } });
      await this.events.append(tx, {
        eventType: moved ? EventTypes.PHYSICAL_FILE_MOVED : EventTypes.PHYSICAL_FILE_UPDATED,
        entityType: 'PHYSICAL_FILE',
        entityId: id,
        dossierId: f.dossierId,
        oldState: { label: f.label, location: locationLabel(f) },
        newState: { code: f.code, label: u.label, location: locationLabel(u) },
      });
    });
    return this.get(user, id);
  }

  /**
   * Sortie d'un original (EF-PH-02). Sans emprunteur, c'est l'utilisateur qui le prend (lecture du QR) ;
   * le prêt à un tiers ou à un collègue demande `original.manage`.
   */
  async lend(user: AuthUser, id: string, input: LendInput) {
    const f = await this.load(user, id);
    const self = !input.borrowerName && (!input.borrowerId || input.borrowerId === user.id);
    if (!self && !hasPermission(user, 'original.manage')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Seul un gestionnaire des originaux peut prêter une chemise à un tiers' });
    if (f.status === 'PRETE') {
      const open = f.loans.find((l) => !l.returnedAt);
      throw new ConflictException({ error: 'ALREADY_LENT', message: `Chemise déjà sortie${open ? ` (détenue par ${holderName(open)})` : ''} : elle doit d’abord être rendue` });
    }
    if (f.status === 'EGAREE') throw new ConflictException({ error: 'FILE_LOST', message: 'Chemise déclarée égarée : déclarez-la retrouvée avant de la prêter' });
    const borrowerId = self ? user.id : (input.borrowerId ?? null);
    if (borrowerId && borrowerId !== user.id) {
      const b = await this.prisma.user.findUnique({ where: { id: borrowerId }, select: { deactivatedAt: true } });
      if (!b || b.deactivatedAt) throw new BadRequestException({ error: 'BORROWER_NOT_FOUND', message: 'Emprunteur introuvable ou inactif' });
    }
    const days = (await this.settings.getNumber('originals.loan_days')) || 7;
    const now = new Date();
    const dueAt = input.dueAt ?? new Date(now.getTime() + days * DAY_MS);
    if (dueAt <= now) throw new BadRequestException({ error: 'INVALID_DUE_DATE', message: 'La date de retour prévue doit être future' });
    await this.prisma.$transaction(async (tx) => {
      // Garde concurrente : un seul prêt ouvert par chemise.
      const changed = await tx.physicalFile.updateMany({ where: { id, status: 'EN_PLACE' }, data: { status: 'PRETE' } });
      if (!changed.count) throw new ConflictException({ error: 'ALREADY_LENT', message: 'Chemise déjà sortie' });
      const loan = await tx.physicalLoan.create({ data: { fileId: id, borrowerId, borrowerName: borrowerId ? null : input.borrowerName!.trim(), purpose: input.purpose ?? null, lentAt: now, dueAt, lentById: user.id } });
      await this.events.append(tx, { eventType: EventTypes.PHYSICAL_FILE_LENT, entityType: 'PHYSICAL_FILE', entityId: id, dossierId: f.dossierId, newState: { code: f.code, loanId: loan.id, borrowerId, borrowerName: loan.borrowerName, dueAt, from: locationLabel(f) }, reason: input.purpose ?? null });
      if (borrowerId && borrowerId !== user.id) {
        await this.notifications.notify(tx, { userIds: [borrowerId], category: 'DOSSIER', type: 'ORIGINAL.LENT', title: `Original ${f.code} sous votre garde`, body: `${f.dossier.reference} — ${f.label}\nÀ rendre le ${dueAt.toLocaleDateString('fr-FR')}.`, link: `/originaux?file=${id}`, dossierId: f.dossierId });
      }
    });
    return this.get(user, id);
  }

  /** Retour : par l'emprunteur ou un gestionnaire ; le rangement peut être mis à jour au passage. */
  async giveBack(user: AuthUser, id: string, location: Location) {
    const f = await this.load(user, id);
    const open = f.loans.find((l) => !l.returnedAt);
    if (f.status !== 'PRETE' || !open) throw new ConflictException({ error: 'NOT_LENT', message: 'Cette chemise n’est pas sortie' });
    if (open.borrowerId !== user.id && !hasPermission(user, 'original.manage')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Seul l’emprunteur ou un gestionnaire des originaux peut enregistrer le retour' });
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.physicalLoan.update({ where: { id: open.id }, data: { returnedAt: now, returnedById: user.id } });
      const u = await tx.physicalFile.update({ where: { id }, data: { status: 'EN_PLACE', room: location.room ?? f.room, cabinet: location.cabinet ?? f.cabinet, shelf: location.shelf ?? f.shelf, box: location.box ?? f.box } });
      await this.events.append(tx, { eventType: EventTypes.PHYSICAL_FILE_RETURNED, entityType: 'PHYSICAL_FILE', entityId: id, dossierId: f.dossierId, newState: { code: f.code, loanId: open.id, late: open.dueAt < now, location: locationLabel(u) } });
    });
    return this.get(user, id);
  }

  async markLost(user: AuthUser, id: string, reason: string) {
    const f = await this.load(user, id);
    if (f.status === 'EGAREE') throw new ConflictException({ error: 'FILE_LOST', message: 'Chemise déjà déclarée égarée' });
    await this.prisma.$transaction(async (tx) => {
      await tx.physicalFile.update({ where: { id }, data: { status: 'EGAREE', lostAt: new Date() } });
      await tx.physicalLoan.updateMany({ where: { fileId: id, returnedAt: null }, data: { returnedAt: new Date(), returnedById: user.id } });
      await this.events.append(tx, { eventType: EventTypes.PHYSICAL_FILE_LOST, entityType: 'PHYSICAL_FILE', entityId: id, dossierId: f.dossierId, oldState: { status: f.status }, newState: { code: f.code, status: 'EGAREE' }, reason });
      await this.notifications.notify(tx, { userIds: [f.dossierOwnerId], excludeUserId: user.id, category: 'ATTENTION', type: 'ORIGINAL.LOST', title: `Original ${f.code} déclaré égaré`, body: `${f.dossier.reference} — ${f.label}\n${reason}`, link: `/originaux?file=${id}`, priority: 'HAUTE', dossierId: f.dossierId });
    });
    return this.get(user, id);
  }

  async markFound(user: AuthUser, id: string, location: Location) {
    const f = await this.load(user, id);
    if (f.status !== 'EGAREE') throw new ConflictException({ error: 'NOT_LOST', message: 'Cette chemise n’est pas déclarée égarée' });
    await this.prisma.$transaction(async (tx) => {
      const u = await tx.physicalFile.update({ where: { id }, data: { status: 'EN_PLACE', lostAt: null, room: location.room ?? f.room, cabinet: location.cabinet ?? f.cabinet, shelf: location.shelf ?? f.shelf, box: location.box ?? f.box } });
      await this.events.append(tx, { eventType: EventTypes.PHYSICAL_FILE_FOUND, entityType: 'PHYSICAL_FILE', entityId: id, dossierId: f.dossierId, newState: { code: f.code, status: 'EN_PLACE', location: locationLabel(u) } });
    });
    return this.get(user, id);
  }

  async remindAll(): Promise<number> {
    return this.tenants.forEachServed('original-loan-reminders', async () => { await this.remindDue(); }, (t, err) => this.logger.error(`Relances des originaux du cabinet ${t.slug} en échec : ${(err as Error).message}`));
  }

  /** Relance des prêts échus, puis escalade vers le responsable du dossier et le prêteur. */
  async remindDue(now = new Date()): Promise<{ reminded: number; escalated: number }> {
    const [every, after] = await Promise.all([this.settings.getNumber('originals.reminder_every_days'), this.settings.getNumber('originals.escalate_after_reminders')]);
    const due = await this.prisma.physicalLoan.findMany({
      where: { returnedAt: null, dueAt: { lte: now } },
      include: { file: { select: { id: true, code: true, label: true, dossierId: true, dossier: { select: { reference: true, ownerId: true, owner: { select: { managerId: true } } } } } }, borrower: { select: { firstName: true, lastName: true, managerId: true } } },
    });
    let reminded = 0;
    let escalated = 0;
    for (const l of due) {
      const action = loanReminderAction(l, now, every || 2, after || 2);
      if (!action) continue;
      const late = Math.max(1, Math.floor((now.getTime() - l.dueAt.getTime()) / DAY_MS));
      const who = l.borrower ? `${l.borrower.firstName} ${l.borrower.lastName}` : (l.borrowerName ?? '—');
      const link = `/originaux?file=${l.fileId}`;
      await this.prisma.$transaction(async (tx) => {
        if (action === 'ESCALATE') {
          await tx.physicalLoan.update({ where: { id: l.id }, data: { escalatedAt: now, lastReminderAt: now } });
          await this.events.append(tx, { eventType: EventTypes.PHYSICAL_LOAN_ESCALATED, entityType: 'PHYSICAL_FILE', entityId: l.fileId, dossierId: l.file.dossierId, actorId: null, newState: { code: l.file.code, loanId: l.id, late, reminders: l.reminderCount } });
          await this.notifications.notify(tx, { userIds: [l.file.dossier.ownerId, l.file.dossier.owner.managerId, l.borrower?.managerId ?? null, l.lentById], category: 'ESCALADE', type: 'ORIGINAL.ESCALATED', title: `Escalade : original ${l.file.code} non rendu`, body: `${l.file.dossier.reference} — ${l.file.label}\nDétenu par ${who}, ${late} jour(s) de retard, ${l.reminderCount} relance(s) sans effet.`, link, priority: 'HAUTE', dossierId: l.file.dossierId });
          escalated++;
        } else {
          await tx.physicalLoan.update({ where: { id: l.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: now } });
          await this.events.append(tx, { eventType: EventTypes.PHYSICAL_LOAN_REMINDED, entityType: 'PHYSICAL_FILE', entityId: l.fileId, dossierId: l.file.dossierId, actorId: null, newState: { code: l.file.code, loanId: l.id, late, reminder: l.reminderCount + 1 } });
          await this.notifications.notify(tx, { userIds: [l.borrowerId, l.lentById], category: 'ATTENTION', type: 'ORIGINAL.REMINDER', title: `Relance : original ${l.file.code} à rendre`, body: `${l.file.dossier.reference} — ${l.file.label}\nDétenu par ${who}, retour attendu depuis ${late} jour(s).`, link, dossierId: l.file.dossierId, dedupKey: `original-reminder:${l.id}:${l.reminderCount + 1}` });
          reminded++;
        }
      });
    }
    return { reminded, escalated };
  }

  // --- Internes ----------------------------------------------------------------------------------

  private async load(user: AuthUser, id: string) {
    const f = await this.prisma.physicalFile.findUnique({ where: { id }, include: { ...fileInclude, dossier: { select: { id: true, reference: true, title: true, ownerId: true } } } });
    if (!f) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Chemise introuvable' });
    await this.scope.assertDossierAccess(user, f.dossierId);
    return { ...f, dossierOwnerId: f.dossier.ownerId };
  }

  private serialize(f: FileRow, now = new Date()) {
    const open = f.loans.find((l) => !l.returnedAt) ?? null;
    return {
      ...f,
      statusLabel: PHYSICAL_STATUS_LABELS[f.status],
      location: locationLabel(f),
      currentLoan: open ? { ...open, holder: holderName(open), overdue: open.dueAt < now } : null,
      labelUrl: appUrl(this.env, `/originaux/scan/${f.code}`, currentTenant().slug),
    };
  }
}

function holderName(l: { borrower: { firstName: string; lastName: string } | null; borrowerName: string | null }): string {
  return l.borrower ? `${l.borrower.firstName} ${l.borrower.lastName}` : (l.borrowerName ?? '—');
}
