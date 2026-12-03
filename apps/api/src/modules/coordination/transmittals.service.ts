import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { Prisma, TransmittalChannel, TransmittalStatus } from '@prisma/client';
import { CronJob } from 'cron';
import { randomBytes } from 'node:crypto';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { AWAITING_RESPONSE, canMoveTransmittal, parseResponseDays, reminderAction, TRANSMITTAL_STATUS_LABELS, transmittalNumber } from './coordination-rules';
import { assertVersionsInDossier } from './coordination.shared';

export interface TransmittalInput {
  kind: string;
  subject: string;
  recipientName: string;
  recipientOrg?: string | null;
  recipientEmail?: string | null;
  recipientUserId?: string | null;
  channel?: TransmittalChannel;
  responseDays?: number | null;
  milestoneId?: string | null;
  replacesId?: string | null;
  items: { documentVersionId: string; label?: string | null }[];
}

const include = {
  items: { orderBy: { position: 'asc' }, include: { documentVersion: { select: { id: true, version: true, fileName: true, sha256: true, document: { select: { id: true, title: true } } } } } },
  reserves: { orderBy: { number: 'asc' }, include: { liftedBy: { select: userPublicSelect } } },
  recipientUser: { select: userPublicSelect },
  createdBy: { select: userPublicSelect },
  issuedBy: { select: userPublicSelect },
  receiptVersion: { select: { id: true, version: true, fileName: true, document: { select: { id: true, title: true } } } },
  milestone: { select: { id: true, code: true, object: true, organization: true, status: true } },
  replaces: { select: { id: true, number: true, status: true } },
  replacedBy: { select: { id: true, number: true, status: true } },
} satisfies Prisma.TransmittalInclude;

type Row = Prisma.TransmittalGetPayload<{ include: typeof include }>;

/**
 * Bordereaux de transmission (CDC ARCHIVA v2.2 §29.3, EF-SY-09 à 12) : chaque passage de relais est daté, ses pièces
 * figées par leurs empreintes, sa réception prouvée, sa réponse attendue dans un délai, relancée puis escaladée.
 */
@Injectable()
export class TransmittalsService implements OnModuleInit {
  private readonly logger = new Logger('Transmittals');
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
    const job = new CronJob('0 15 7 * * *', () => void this.remindAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('transmittal-reminders', job);
    job.start();
  }

  async kinds() {
    return Object.entries(parseResponseDays(await this.settings.get('transmittal.response_days'))).map(([kind, days]) => ({ kind, days }));
  }

  async list(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.transmittal.findMany({ where: { dossierId }, include, orderBy: { createdAt: 'desc' } });
    return rows.map((r) => this.serialize(r));
  }

  /** Bordereaux adressés à l'utilisateur (destinataire interne) en attente de sa réponse. */
  async inbox(user: AuthUser) {
    const rows = await this.prisma.transmittal.findMany({ where: { recipientUserId: user.id, status: { in: AWAITING_RESPONSE } }, include: { ...include, dossier: { select: { id: true, reference: true, title: true } } }, orderBy: { issuedAt: 'asc' } });
    return rows.map((r) => ({ ...this.serialize(r), dossier: r.dossier }));
  }

  async get(user: AuthUser, id: string) {
    const t = await this.prisma.transmittal.findUnique({ where: { id }, include });
    if (!t) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Bordereau introuvable' });
    if (t.recipientUserId !== user.id) await this.scope.assertDossierAccess(user, t.dossierId);
    return this.serialize(t);
  }

  /** Vérification d'un bordereau imprimé (QR code) : numéro, dossier, pièces et empreintes. */
  async verify(code: string) {
    const t = await this.prisma.transmittal.findUnique({ where: { verificationCode: code.trim().toUpperCase() }, include: { items: { include: { documentVersion: { select: { fileName: true, version: true } } } }, dossier: { select: { reference: true } } } });
    if (!t) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Aucun bordereau ne correspond à ce code' });
    return { number: t.number, dossier: t.dossier.reference, status: t.status, label: TRANSMITTAL_STATUS_LABELS[t.status], subject: t.subject, recipient: t.recipientOrg ?? t.recipientName, issuedAt: t.issuedAt, items: t.items.map((i) => ({ fileName: i.documentVersion.fileName, version: i.documentVersion.version, sha256: i.sha256 })) };
  }

  async create(user: AuthUser, dossierId: string, input: TransmittalInput) {
    await this.scope.assertDossierAccess(user, dossierId);
    const id = await this.prisma.$transaction((tx) => this.createInTx(tx, user, dossierId, input));
    return this.get(user, id);
  }

  /** Création à l'état Préparé (appelée aussi par un jalon externe pour le bordereau de réponse à un complément). */
  async createInTx(tx: Tx, user: AuthUser, dossierId: string, input: TransmittalInput): Promise<string> {
    const kind = input.recipientUserId ? 'INTERNE' : input.kind.trim().toUpperCase();
    const delays = parseResponseDays(await this.settings.get('transmittal.response_days'));
    const responseDays = input.responseDays ?? delays[kind] ?? delays.AUTRE ?? 15;
    if (input.items.length) await assertVersionsInDossier(tx, dossierId, input.items.map((i) => i.documentVersionId));
    if (input.milestoneId) {
      const m = await tx.externalMilestone.findUnique({ where: { id: input.milestoneId }, select: { dossierId: true } });
      if (!m || m.dossierId !== dossierId) throw new BadRequestException({ error: 'MILESTONE_NOT_IN_DOSSIER', message: 'Le jalon indiqué n’appartient pas à ce dossier' });
    }
    if (input.recipientUserId) {
      const u = await tx.user.findUnique({ where: { id: input.recipientUserId }, select: { id: true, deactivatedAt: true } });
      if (!u || u.deactivatedAt) throw new BadRequestException({ error: 'RECIPIENT_NOT_FOUND', message: 'Destinataire interne introuvable ou inactif' });
    }
    if (input.replacesId) {
      const old = await tx.transmittal.findUnique({ where: { id: input.replacesId }, select: { dossierId: true, status: true, replacedBy: { select: { id: true } } } });
      if (!old || old.dossierId !== dossierId) throw new BadRequestException({ error: 'REPLACED_NOT_IN_DOSSIER', message: 'Le bordereau remplacé n’appartient pas à ce dossier' });
      if (old.status !== 'REFUSE') throw new ConflictException({ error: 'REPLACED_NOT_REFUSED', message: 'Seul un bordereau refusé peut être remplacé par une nouvelle version' });
      if (old.replacedBy) throw new ConflictException({ error: 'ALREADY_REPLACED', message: 'Ce bordereau a déjà été remplacé' });
    }
    const year = new Date().getUTCFullYear();
    const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES (${`TRANSMITTAL:${year}`}, 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    const t = await tx.transmittal.create({
      data: {
        number: transmittalNumber(year, seq.lastValue),
        dossierId,
        kind,
        subject: input.subject.trim(),
        recipientName: input.recipientName.trim(),
        recipientOrg: input.recipientOrg ?? null,
        recipientEmail: input.recipientEmail ?? null,
        recipientUserId: input.recipientUserId ?? null,
        channel: input.recipientUserId ? 'PLATEFORME' : (input.channel ?? 'DEPOT_PHYSIQUE'),
        responseDays,
        milestoneId: input.milestoneId ?? null,
        replacesId: input.replacesId ?? null,
        verificationCode: randomBytes(8).toString('hex').toUpperCase().slice(0, 12),
        createdById: user.id,
        items: { create: input.items.map((i, position) => ({ documentVersionId: i.documentVersionId, label: i.label ?? null, position })) },
      },
    });
    await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_CREATED, entityType: 'TRANSMITTAL', entityId: t.id, dossierId, newState: { number: t.number, kind: t.kind, subject: t.subject, recipient: t.recipientOrg ?? t.recipientName, items: input.items.length, milestoneId: t.milestoneId, replacesId: t.replacesId } });
    return t.id;
  }

  /** Modification d'un bordereau préparé : destinataire, objet, liste des pièces. */
  async update(user: AuthUser, id: string, input: Partial<TransmittalInput>) {
    const t = await this.load(user, id);
    if (t.status !== 'PREPARE') throw new ConflictException({ error: 'TRANSMITTAL_FROZEN', message: 'Un bordereau émis ne peut plus être modifié' });
    if (input.items?.length) await assertVersionsInDossier(this.prisma, t.dossierId, input.items.map((i) => i.documentVersionId));
    await this.prisma.$transaction(async (tx) => {
      const { items, kind, milestoneId: _m, replacesId: _r, recipientUserId: _u, ...rest } = input;
      await tx.transmittal.update({ where: { id }, data: { ...rest, ...(kind ? { kind: kind.toUpperCase() } : {}) } });
      if (items) {
        await tx.transmittalItem.deleteMany({ where: { transmittalId: id } });
        await tx.transmittalItem.createMany({ data: items.map((i, position) => ({ transmittalId: id, documentVersionId: i.documentVersionId, label: i.label ?? null, position })) });
      }
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_UPDATED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { ...input, items: items?.length } });
    });
    return this.get(user, id);
  }

  /** Émission : les pièces sont figées par leurs empreintes, le délai de réponse commence. */
  async issue(user: AuthUser, id: string) {
    const t = await this.load(user, id);
    this.assertMove(t.status, 'EMIS');
    if (!t.items.length) throw new ConflictException({ error: 'TRANSMITTAL_EMPTY', message: 'Ajouter au moins une pièce avant d’émettre le bordereau' });
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      for (const item of t.items) await tx.transmittalItem.update({ where: { id: item.id }, data: { sha256: item.documentVersion.sha256 } });
      await tx.transmittal.update({ where: { id }, data: { status: 'EMIS', issuedAt: now, issuedById: user.id, dueAt: t.responseDays ? new Date(now.getTime() + t.responseDays * 86_400_000) : null } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_ISSUED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { number: t.number, status: 'EMIS', items: t.items.map((i) => ({ fileName: i.documentVersion.fileName, version: i.documentVersion.version, sha256: i.documentVersion.sha256 })) } });
      if (t.replacesId) await this.close(tx, t.replacesId, `Remplacé par le bordereau ${t.number}`);
      if (t.recipientUserId) {
        await this.notifications.notify(tx, { userIds: [t.recipientUserId], excludeUserId: user.id, category: 'DOSSIER', type: 'TRANSMITTAL.RECEIVED', title: `Bordereau ${t.number} à examiner`, body: `${t.subject}\nRéponse attendue sous ${t.responseDays ?? '—'} jour(s).`, link: `/dossiers/${t.dossierId}?tab=bordereaux`, dossierId: t.dossierId });
      }
    });
    return this.get(user, id);
  }

  /**
   * Réception (accusé horodaté). Destinataire interne : il accuse réception lui-même. Destinataire hors plateforme
   * (EF-SY-11) : l'émetteur enregistre la preuve de dépôt (numéro de récépissé et/ou pièce numérisée).
   */
  async receive(user: AuthUser, id: string, input: { receiptRef?: string | null; receiptVersionId?: string | null; receivedAt?: Date | null }) {
    const t = await this.load(user, id, true);
    this.assertMove(t.status, 'RECU');
    this.assertRecipientSide(user, t);
    if (!t.recipientUserId && !input.receiptRef?.trim() && !input.receiptVersionId) throw new BadRequestException({ error: 'RECEIPT_PROOF_REQUIRED', message: 'Destinataire hors plateforme : indiquer le numéro de récépissé ou joindre la preuve de dépôt' });
    if (input.receiptVersionId) await assertVersionsInDossier(this.prisma, t.dossierId, [input.receiptVersionId]);
    const receivedAt = input.receivedAt ?? new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittal.update({ where: { id }, data: { status: 'RECU', receivedAt, receiptRef: input.receiptRef?.trim() || null, receiptVersionId: input.receiptVersionId ?? null } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_RECEIVED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { number: t.number, status: 'RECU', receivedAt, receiptRef: input.receiptRef ?? null, receiptVersionId: input.receiptVersionId ?? null, recordedBy: t.recipientUserId ? 'DESTINATAIRE' : 'EMETTEUR' } });
      await this.notifySender(tx, user, t, 'TRANSMITTAL.RECEIVED', `Bordereau ${t.number} reçu`);
    });
    return this.get(user, id);
  }

  async startReview(user: AuthUser, id: string) {
    const t = await this.load(user, id, true);
    this.assertMove(t.status, 'EN_EXAMEN');
    this.assertRecipientSide(user, t);
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittal.update({ where: { id }, data: { status: 'EN_EXAMEN', reviewStartedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_REVIEW_STARTED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { number: t.number, status: 'EN_EXAMEN' } });
    });
    return this.get(user, id);
  }

  /** Réponse du destinataire : accepté, accepté avec réserves numérotées, ou refusé avec motifs. */
  async decide(user: AuthUser, id: string, input: { decision: Extract<TransmittalStatus, 'ACCEPTE' | 'ACCEPTE_RESERVES' | 'REFUSE'>; comment?: string | null; reserves?: string[] }) {
    const t = await this.load(user, id, true);
    this.assertMove(t.status, input.decision);
    this.assertRecipientSide(user, t);
    const comment = input.comment?.trim() || null;
    const reserves = (input.reserves ?? []).map((r) => r.trim()).filter(Boolean);
    if (input.decision === 'REFUSE' && !comment) throw new BadRequestException({ error: 'COMMENT_REQUIRED', message: 'Indiquer les motifs du refus' });
    if (input.decision === 'ACCEPTE_RESERVES' && !reserves.length) throw new BadRequestException({ error: 'RESERVES_REQUIRED', message: 'Lister au moins une réserve' });
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittal.update({ where: { id }, data: { status: input.decision, decidedAt: new Date(), decisionComment: comment } });
      if (input.decision === 'ACCEPTE_RESERVES') await tx.transmittalReserve.createMany({ data: reserves.map((description, i) => ({ transmittalId: id, number: i + 1, description })) });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_DECIDED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { number: t.number, status: input.decision, label: TRANSMITTAL_STATUS_LABELS[input.decision], reserves: reserves.length || undefined }, reason: comment });
      await this.notifySender(tx, user, t, `TRANSMITTAL.${input.decision}`, `Bordereau ${t.number} : ${TRANSMITTAL_STATUS_LABELS[input.decision].toLowerCase()}`, comment, input.decision === 'REFUSE' ? 'HAUTE' : 'NORMALE');
    });
    return this.get(user, id);
  }

  /** Réserve corrigée par l'émetteur (EF-SY-12). */
  async correctReserve(user: AuthUser, reserveId: string, correction: string) {
    const r = await this.prisma.transmittalReserve.findUnique({ where: { id: reserveId } });
    if (!r) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Réserve introuvable' });
    const t = await this.load(user, r.transmittalId);
    if (r.status !== 'OUVERTE') throw new ConflictException({ error: 'RESERVE_NOT_OPEN', message: 'Seule une réserve ouverte peut être déclarée corrigée' });
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittalReserve.update({ where: { id: reserveId }, data: { status: 'CORRIGEE', correctedAt: new Date(), correction } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_RESERVE_CORRECTED, entityType: 'TRANSMITTAL', entityId: t.id, dossierId: t.dossierId, newState: { number: t.number, reserve: r.number }, reason: correction });
      await this.notifications.notify(tx, { userIds: [t.recipientUserId], excludeUserId: user.id, category: 'DOSSIER', type: 'TRANSMITTAL.RESERVE_CORRECTED', title: `Bordereau ${t.number} : réserve n° ${r.number} corrigée`, body: correction, link: `/dossiers/${t.dossierId}?tab=bordereaux`, dossierId: t.dossierId });
    });
    return this.get(user, t.id);
  }

  /** Levée d'une réserve par le destinataire ; la dernière levée clôt le bordereau. */
  async liftReserve(user: AuthUser, reserveId: string) {
    const r = await this.prisma.transmittalReserve.findUnique({ where: { id: reserveId } });
    if (!r) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Réserve introuvable' });
    const t = await this.load(user, r.transmittalId, true);
    this.assertRecipientSide(user, t);
    if (r.status === 'LEVEE') throw new ConflictException({ error: 'RESERVE_ALREADY_LIFTED', message: 'Réserve déjà levée' });
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittalReserve.update({ where: { id: reserveId }, data: { status: 'LEVEE', liftedAt: new Date(), liftedById: user.id } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_RESERVE_LIFTED, entityType: 'TRANSMITTAL', entityId: t.id, dossierId: t.dossierId, newState: { number: t.number, reserve: r.number } });
      const open = await tx.transmittalReserve.count({ where: { transmittalId: t.id, status: { not: 'LEVEE' } } });
      if (!open) await this.close(tx, t.id, 'Toutes les réserves sont levées');
    });
    return this.get(user, t.id);
  }

  async cancel(user: AuthUser, id: string, reason: string) {
    const t = await this.load(user, id);
    this.assertMove(t.status, 'ANNULE');
    await this.prisma.$transaction(async (tx) => {
      await tx.transmittal.update({ where: { id }, data: { status: 'ANNULE', cancelledAt: new Date(), cancelReason: reason } });
      await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_CANCELLED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, oldState: { status: t.status }, newState: { number: t.number, status: 'ANNULE' }, reason });
    });
    return this.get(user, id);
  }

  // --- Relances (EF-SY-10) -----------------------------------------------------------------------

  async remindAll(): Promise<number> {
    return this.tenants.forEachServed('transmittal-reminders', async () => { await this.remindDue(); }, (t, err) => this.logger.error(`Relances des bordereaux du cabinet ${t.slug} en échec : ${(err as Error).message}`));
  }

  async remindDue(now = new Date()): Promise<{ reminded: number; escalated: number }> {
    const [every, after] = await Promise.all([this.settings.getNumber('transmittal.reminder_every_days'), this.settings.getNumber('transmittal.escalate_after_reminders')]);
    const due = await this.prisma.transmittal.findMany({ where: { status: { in: AWAITING_RESPONSE }, dueAt: { lte: now } }, include: { dossier: { select: { reference: true, ownerId: true, owner: { select: { managerId: true } } } } } });
    let reminded = 0;
    let escalated = 0;
    for (const t of due) {
      const action = reminderAction(t, now, every || 3, after || 2);
      if (!action) continue;
      await this.prisma.$transaction(async (tx) => {
        const late = Math.floor((now.getTime() - t.dueAt!.getTime()) / 86_400_000);
        if (action === 'ESCALATE') {
          await tx.transmittal.update({ where: { id: t.id }, data: { escalatedAt: now, lastReminderAt: now } });
          await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_ESCALATED, entityType: 'TRANSMITTAL', entityId: t.id, dossierId: t.dossierId, actorId: null, newState: { number: t.number, status: t.status, daysLate: late, reminders: t.reminderCount } });
          await this.notifications.notify(tx, { userIds: [t.dossier.ownerId, t.dossier.owner.managerId], category: 'ESCALADE', type: 'TRANSMITTAL.ESCALATED', title: `Escalade : bordereau ${t.number} sans réponse`, body: `${t.dossier.reference} — ${t.subject}\nDestinataire : ${t.recipientOrg ?? t.recipientName}\n${late} jour(s) de retard, ${t.reminderCount} relance(s) restée(s) sans effet.`, link: `/dossiers/${t.dossierId}?tab=bordereaux`, priority: 'HAUTE', dossierId: t.dossierId });
          escalated++;
        } else {
          await tx.transmittal.update({ where: { id: t.id }, data: { reminderCount: { increment: 1 }, lastReminderAt: now } });
          await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_REMINDED, entityType: 'TRANSMITTAL', entityId: t.id, dossierId: t.dossierId, actorId: null, newState: { number: t.number, status: t.status, daysLate: late, reminder: t.reminderCount + 1 } });
          await this.notifications.notify(tx, { userIds: [t.createdById, t.recipientUserId], category: 'ATTENTION', type: 'TRANSMITTAL.REMINDER', title: `Relance : bordereau ${t.number} sans réponse`, body: `${t.dossier.reference} — ${t.subject}\nDestinataire : ${t.recipientOrg ?? t.recipientName}\nRéponse attendue depuis ${late} jour(s).`, link: `/dossiers/${t.dossierId}?tab=bordereaux`, dossierId: t.dossierId, dedupKey: `transmittal-reminder:${t.id}:${t.reminderCount + 1}` });
          reminded++;
        }
      });
    }
    return { reminded, escalated };
  }

  // --- Internes ----------------------------------------------------------------------------------

  private async close(tx: Tx, id: string, reason: string) {
    const t = await tx.transmittal.update({ where: { id }, data: { status: 'CLOS', closedAt: new Date() } });
    await this.events.append(tx, { eventType: EventTypes.TRANSMITTAL_CLOSED, entityType: 'TRANSMITTAL', entityId: id, dossierId: t.dossierId, newState: { number: t.number, status: 'CLOS' }, reason });
  }

  private assertMove(from: TransmittalStatus, to: TransmittalStatus) {
    if (!canMoveTransmittal(from, to)) throw new ConflictException({ error: 'INVALID_TRANSMITTAL_TRANSITION', message: `Passage impossible : ${TRANSMITTAL_STATUS_LABELS[from]} → ${TRANSMITTAL_STATUS_LABELS[to]}` });
  }

  /** Côté destinataire : l'utilisateur destinataire (interne), ou l'émetteur habilité qui enregistre la réponse d'un tiers hors plateforme. */
  private assertRecipientSide(user: AuthUser, t: { recipientUserId: string | null }) {
    if (t.recipientUserId ? t.recipientUserId !== user.id : !hasPermission(user, 'transmittal.manage')) {
      throw new ForbiddenException({ error: 'NOT_RECIPIENT', message: t.recipientUserId ? 'Seul le destinataire du bordereau peut y répondre' : 'Permission transmittal.manage requise' });
    }
  }

  private async load(user: AuthUser, id: string, recipientAllowed = false) {
    const t = await this.prisma.transmittal.findUnique({ where: { id }, include });
    if (!t) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Bordereau introuvable' });
    if (!(recipientAllowed && t.recipientUserId === user.id)) {
      await this.scope.assertDossierAccess(user, t.dossierId);
      if (!hasPermission(user, 'transmittal.manage')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Permission transmittal.manage requise' });
    }
    return t;
  }

  private async notifySender(tx: Tx, actor: AuthUser, t: Row, type: string, title: string, body?: string | null, priority: 'NORMALE' | 'HAUTE' = 'NORMALE') {
    await this.notifications.notify(tx, { userIds: [t.createdById, t.issuedById], excludeUserId: actor.id, category: 'DOSSIER', type, title, body: [t.subject, body].filter(Boolean).join('\n'), link: `/dossiers/${t.dossierId}?tab=bordereaux`, priority, dossierId: t.dossierId });
  }

  private serialize(t: Row, now = new Date()) {
    return {
      ...t,
      label: TRANSMITTAL_STATUS_LABELS[t.status],
      overdue: AWAITING_RESPONSE.includes(t.status) && !!t.dueAt && t.dueAt < now,
      openReserves: t.reserves.filter((r) => r.status !== 'LEVEE').length,
    };
  }
}
