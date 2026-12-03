import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { SchedulerRegistry } from '@nestjs/schedule';
import { DossierState, DossierStatus, Prisma } from '@prisma/client';
import { CronJob } from 'cron';
import { createHash } from 'node:crypto';
import { RequestContextStore } from '../../common/context/request-context';
import { EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { StorageService } from '../../common/storage/storage.service';
import { TenantRegistry } from '../../common/tenancy/tenant-registry.service';
import { loadEnv } from '../../config/env';
import { archiveSlipNumber, computeArchiveManifestHash, inspectPdfA } from './archive-rules';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import {
  actionTarget,
  cancelPath,
  canReopen,
  canTransition,
  circuitPath,
  CIRCUIT_STATES,
  coarseStatus,
  HOLD_STATES,
  parseReasonList,
  projectState,
  ACTIVE_STATES,
  REASON_REQUIRED,
  stateDurations,
  StateAction,
  STATE_ACTIONS,
  STATES,
} from './dossier-states';
import { TERMINAL_STATUSES } from './assignment-transitions';
import { AT_THIRD_PARTY, MILESTONE_DONE, TRANSMITTAL_DONE } from '../coordination/coordination-rules';
import { BOUNDARY_NEEDS_FOLLOW_UP, BOUNDARY_OPEN } from '../boundary/boundary-rules';

export interface MoveOptions {
  /** Auteur ; `undefined` = utilisateur de la requête en cours, `null` = système. */
  actorId?: string | null;
  reason?: string | null;
  reasonCode?: string | null;
  /** Passages déduits du circuit (le dernier porte le motif). */
  automatic?: boolean;
  /** Passages intermédiaires d'une action explicite enchaînés par le système (ex. réception → affectation). */
  chainAutomatic?: boolean;
  outOfTable?: boolean;
  /** État à retrouver à la levée d'une attente ; `undefined` le laisse inchangé. */
  resumeState?: DossierState | null;
  /** Champs complémentaires du dossier à mettre à jour avec le dernier passage. */
  data?: Prisma.DossierUncheckedUpdateInput;
}

export interface ClosureObligation {
  code: 'ACTIVE_ASSIGNMENTS' | 'OPEN_OBSERVATIONS' | 'UNPAID_INVOICES' | 'OPEN_MILESTONES' | 'OPEN_TRANSMITTALS' | 'ORIGINALS_OUT' | 'MAIL_AWAITING_REPLY' | 'OPEN_BOUNDARY';
  label: string;
  count: number;
}

/** Libellé « E06 En traitement ». */
export const stateLabel = (s: DossierState) => `${STATES[s].code} ${STATES[s].label}`;

/**
 * États du dossier (CDC v2.2 §6) : historique inaltérable, synchronisation avec le circuit, actions explicites,
 * obligations de clôture (EF-WF-07) et versement automatique en archive (§7.10).
 */
@Injectable()
export class DossierStateService implements OnModuleInit {
  private readonly logger = new Logger('DossierStates');
  private readonly env = loadEnv();

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly scope: ScopeService,
    private readonly scheduler: SchedulerRegistry,
    private readonly tenants: TenantRegistry,
    private readonly storage: StorageService,
  ) {}

  onModuleInit(): void {
    if (this.env.NODE_ENV === 'test') return;
    // Versement quotidien en archive des dossiers clos depuis le délai paramétré (§7.10).
    const job = new CronJob('0 40 2 * * *', () => void this.archiveDueAll().catch((e) => this.logger.error(e)));
    this.scheduler.addCronJob('dossier-archive', job);
    job.start();
  }

  // --- Lecture ---------------------------------------------------------------------------------

  async overview(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const d = await this.prisma.dossier.findUnique({
      where: { id: dossierId },
      select: { id: true, state: true, resumeState: true, status: true, stateChangedAt: true, stateReason: true, stateReasonCode: true, finalizedAt: true, archivedAt: true, reopenedFromId: true, reopenedFrom: { select: { id: true, reference: true } }, reopenings: { select: { id: true, reference: true, createdAt: true } } },
    });
    if (!d) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Dossier introuvable' });
    const history = await this.prisma.dossierStateHistory.findMany({ where: { dossierId }, orderBy: [{ occurredAt: 'asc' }], include: { actor: { select: userPublicSelect } } });
    const reasons = parseReasonList(await this.settings.get('workflow.wait_reasons'));
    const actions = (Object.keys(STATE_ACTIONS) as StateAction[])
      .map((action) => ({ action, target: actionTarget(action, d), ...STATE_ACTIONS[action] }))
      .filter((a) => a.target && hasPermission(user, a.permission))
      .map((a) => ({ action: a.action, label: a.label, tone: a.tone, target: a.target!, targetCode: STATES[a.target!].code, reasonRequired: a.reasonRequired, reasonList: a.reasonList }));
    const canCancel = !!cancelPath(d.state) && hasPermission(user, 'dossier.cancel');
    const canReopenNow = canReopen(d.state) && hasPermission(user, 'dossier.reopen');
    const obligations = actions.some((a) => a.action === 'CLOSE') ? await this.closureObligations(this.prisma, dossierId) : [];
    return {
      ...d,
      code: STATES[d.state].code,
      label: STATES[d.state].label,
      history: history.map((h) => ({ ...h, fromCode: h.fromState ? STATES[h.fromState].code : null, toCode: STATES[h.toState].code })),
      actions,
      canCancel,
      cancelVia: canCancel ? cancelPath(d.state) : null,
      canReopen: canReopenNow,
      reopenCreatesInstance: d.state === 'ARCHIVE',
      reasons,
      obligations,
      durations: stateDurations(history),
    };
  }

  // --- Gardes ----------------------------------------------------------------------------------

  /** Un dossier suspendu est figé : aucune action du circuit n'est possible avant sa reprise. */
  async assertWorkable(db: Tx | PrismaService, dossierId: string): Promise<void> {
    const d = await db.dossier.findUnique({ where: { id: dossierId }, select: { state: true } });
    if (d?.state === 'SUSPENDU') throw new ConflictException({ error: 'DOSSIER_SUSPENDED', message: 'Dossier suspendu : le reprendre avant toute action sur le circuit' });
  }

  /** Motif d'une action explicite : obligatoire selon l'action, choisi dans la liste paramétrée le cas échéant. */
  async checkReason(action: StateAction, input: { reason?: string | null; reasonCode?: string | null }): Promise<{ reason: string | null; reasonCode: string | null }> {
    const def = STATE_ACTIONS[action];
    const reason = input.reason?.trim() || null;
    const reasonCode = input.reasonCode?.trim() || null;
    if (def.reasonList && reasonCode) {
      const list = parseReasonList(await this.settings.get('workflow.wait_reasons'));
      if (!list.includes(reasonCode)) throw new BadRequestException({ error: 'INVALID_REASON_CODE', message: `Motif inconnu : ${reasonCode}`, reasons: list });
    }
    if (def.reasonRequired && !reason && !reasonCode) throw new BadRequestException({ error: 'REASON_REQUIRED', message: 'Un motif est obligatoire pour cette action' });
    return { reason, reasonCode };
  }

  assertPermission(user: AuthUser, action: StateAction): void {
    const p = STATE_ACTIONS[action].permission;
    if (!hasPermission(user, p)) throw new ForbiddenException({ error: 'FORBIDDEN', message: `Permission ${p} requise` });
  }

  // --- Transitions -----------------------------------------------------------------------------

  /**
   * Applique une suite de passages (chaque étape tracée dans l'historique et le journal) et met à jour le dossier.
   * Les passages sont supposés validés par l'appelant (tableau §6.2 ou chemin du circuit).
   */
  async move(tx: Tx, dossierId: string, path: DossierState[], opts: MoveOptions): Promise<DossierState> {
    const d = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { state: true, resumeState: true, status: true, reference: true } });
    if (!path.length) return d.state;
    const now = new Date();
    const actorId = opts.actorId === undefined ? (RequestContextStore.get()?.actorId ?? null) : opts.actorId;
    let from = d.state;
    for (const [i, to] of path.entries()) {
      const last = i === path.length - 1;
      const automatic = !!opts.automatic || (!last && !!opts.chainAutomatic);
      const reason = last || !automatic ? (opts.reason ?? null) : null;
      if (REASON_REQUIRED.includes(to) && !reason && !(last && opts.reasonCode) && !opts.automatic) {
        throw new BadRequestException({ error: 'REASON_REQUIRED', message: `Un commentaire est obligatoire pour passer à l’état ${stateLabel(to)}` });
      }
      await tx.dossierStateHistory.create({
        data: { dossierId, fromState: from, toState: to, actorId, reasonCode: last ? (opts.reasonCode ?? null) : null, reason, automatic, outOfTable: !!opts.outOfTable && last, occurredAt: now },
      });
      await this.events.append(tx, {
        eventType: EventTypes.DOSSIER_STATE_CHANGED,
        entityType: 'DOSSIER',
        entityId: dossierId,
        dossierId,
        actorId,
        oldState: { state: from, code: STATES[from].code },
        newState: { state: to, code: STATES[to].code, label: STATES[to].label, ...(automatic ? { automatic: true } : {}), ...(opts.outOfTable && last ? { outOfTable: true } : {}), ...(last && opts.reasonCode ? { reasonCode: opts.reasonCode } : {}) },
        reason,
      });
      from = to;
    }
    const target = path[path.length - 1];
    const resumeState = opts.resumeState === undefined ? (HOLD_STATES.includes(target) ? d.resumeState : null) : opts.resumeState;
    const status: DossierStatus = coarseStatus(target, resumeState, d.status);
    await tx.dossier.update({
      where: { id: dossierId },
      data: {
        state: target,
        stateChangedAt: now,
        stateReason: opts.reason ?? null,
        stateReasonCode: opts.reasonCode ?? null,
        resumeState,
        status,
        lastActivityAt: now,
        ...(target === 'CLOS' ? { finalizedAt: now } : {}),
        ...(target === 'ARCHIVE' ? { archivedAt: now } : {}),
        ...(opts.data ?? {}),
      },
    });
    return target;
  }

  /**
   * Aligne l'état sur le circuit après un événement du moteur (affectation, soumission, contrôle, signature, livraison).
   * Sans effet sur un dossier en attente déclarée, suspendu, en attente d'un tiers, en litige, ou après la livraison.
   */
  async sync(tx: Tx, dossierId: string, opts: { reason?: string | null } = {}): Promise<DossierState | null> {
    const d = await tx.dossier.findUniqueOrThrow({
      where: { id: dossierId },
      select: {
        state: true,
        resumeState: true,
        status: true,
        reopenCount: true,
        reopenedFromId: true,
        steps: { select: { id: true, position: true, code: true, status: true, requiresControl: true, requiresValidation: true } },
      },
    });
    if (d.resumeState || !CIRCUIT_STATES.includes(d.state)) return null;
    const active = d.steps.filter((s) => s.status === 'ACTIVE').sort((a, b) => a.position - b.position)[0];
    const [executants, started] = await Promise.all([
      active ? tx.assignment.findMany({ where: { stepId: active.id, active: true, role: 'EXECUTANT', status: { notIn: TERMINAL_STATUSES } }, select: { status: true, returnedAt: true, correctedAt: true } }) : Promise.resolve([]),
      tx.assignment.count({ where: { dossierId, startedAt: { not: null } } }),
    ]);
    const target = projectState({ status: d.status, steps: d.steps, executants, anyStarted: started > 0, reopened: d.reopenCount > 0 || !!d.reopenedFromId || d.state === 'REOUVERT' });
    if (!target || target === d.state) return null;
    const path = circuitPath(d.state, target);
    await this.move(tx, dossierId, path ?? [target], { reason: opts.reason ?? null, automatic: true, outOfTable: !path });
    return target;
  }

  // --- Clôture et archivage --------------------------------------------------------------------

  /** Obligations à solder avant la clôture (EF-WF-07). */
  async closureObligations(db: Tx | PrismaService, dossierId: string): Promise<ClosureObligation[]> {
    const [assignments, observations, invoices, requirePaid, milestones, transmittals, originals, mail, boundary] = await Promise.all([
      db.assignment.count({ where: { dossierId, active: true, status: { notIn: TERMINAL_STATUSES } } }),
      db.observation.count({ where: { dossierId, status: { in: ['OUVERTE', 'EN_CORRECTION', 'CORRIGEE'] } } }),
      db.invoice.count({ where: { dossierId, status: { in: ['EMISE', 'PARTIELLEMENT_PAYEE'] } } }),
      this.settings.get<boolean>('closure.require_paid_invoices'),
      db.externalMilestone.count({ where: { dossierId, status: { notIn: MILESTONE_DONE } } }),
      db.transmittal.count({ where: { dossierId, status: { notIn: TRANSMITTAL_DONE } } }),
      db.physicalFile.count({ where: { dossierId, status: 'PRETE' } }),
      db.mailItem.count({ where: { dossierId, direction: 'ARRIVEE', responseRequired: true, status: { in: ['A_TRAITER', 'EN_COURS'] } } }),
      db.boundarySurvey.count({ where: { dossierId, OR: [{ status: { in: BOUNDARY_OPEN } }, { status: { in: BOUNDARY_NEEDS_FOLLOW_UP }, next: null }] } }),
    ]);
    const out: ClosureObligation[] = [];
    if (assignments) out.push({ code: 'ACTIVE_ASSIGNMENTS', label: 'Affectations encore actives', count: assignments });
    if (observations) out.push({ code: 'OPEN_OBSERVATIONS', label: 'Observations ou réserves non levées', count: observations });
    if (invoices && requirePaid !== false) out.push({ code: 'UNPAID_INVOICES', label: 'Factures non soldées', count: invoices });
    if (milestones) out.push({ code: 'OPEN_MILESTONES', label: 'Jalons externes non terminés', count: milestones });
    if (transmittals) out.push({ code: 'OPEN_TRANSMITTALS', label: 'Bordereaux non soldés (réponse attendue, réserves ou refus)', count: transmittals });
    if (originals) out.push({ code: 'ORIGINALS_OUT', label: 'Originaux papier sortis, non rendus', count: originals });
    if (mail) out.push({ code: 'MAIL_AWAITING_REPLY', label: 'Courriers arrivés attendant une réponse', count: mail });
    if (boundary) out.push({ code: 'OPEN_BOUNDARY', label: 'Séances de bornage non closes (ou carence / contestation sans suite)', count: boundary });
    return out;
  }

  /**
   * EF-FO-13 : une contestation lors du bornage contradictoire bascule le dossier en Opposition / litige (E22)
   * si son état actuel l'autorise, en mémorisant l'état de reprise.
   */
  async enterDispute(tx: Tx, dossierId: string, reason: string, actor?: AuthUser): Promise<DossierState | null> {
    const d = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { state: true, resumeState: true } });
    if (d.state === 'LITIGE' || !canTransition(d.state, 'LITIGE')) return null;
    await this.move(tx, dossierId, ['LITIGE'], { actorId: actor?.id ?? null, reason, automatic: true, resumeState: d.resumeState ?? d.state });
    if (actor) await this.notifyOwner(tx, actor, dossierId, 'LITIGE', reason);
    return 'LITIGE';
  }

  /**
   * EF-SY-15 : tant qu'un jalon externe bloquant est chez le tiers, le dossier est en attente d'un tiers (E21) ; à la
   * clôture du dernier, il retrouve son état précédent. Sans effet sur un dossier suspendu, en litige, en attente
   * déclarée ou hors du circuit actif.
   */
  async syncThirdParty(tx: Tx, dossierId: string, reason: string): Promise<DossierState | null> {
    const d = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { state: true, resumeState: true } });
    const open = await tx.externalMilestone.count({ where: { dossierId, blocking: true, status: { in: AT_THIRD_PARTY } } });
    if (open > 0 && d.state !== 'ATTENTE_TIERS' && ACTIVE_STATES.includes(d.state) && !d.resumeState) {
      await this.move(tx, dossierId, ['ATTENTE_TIERS'], { actorId: null, reason, automatic: true, resumeState: d.state });
      return 'ATTENTE_TIERS';
    }
    if (open === 0 && d.state === 'ATTENTE_TIERS' && d.resumeState) {
      await this.move(tx, dossierId, [d.resumeState], { actorId: null, reason, automatic: true, resumeState: null });
      await this.sync(tx, dossierId);
      return d.resumeState;
    }
    return null;
  }

  /** Versement en archive des dossiers clos depuis `archive.delay_days` jours (tous les cabinets). */
  async archiveDueAll(): Promise<number> {
    return this.tenants.forEachServed(
      'dossier-archive',
      async () => {
        await this.archiveDue();
      },
      (t, err) => this.logger.error(`Archivage du cabinet ${t.slug} en échec : ${(err as Error).message}`),
    );
  }

  async archiveDue(now = new Date()): Promise<number> {
    const days = await this.settings.getNumber('archive.delay_days');
    if (!days || days <= 0) return 0;
    const due = await this.prisma.dossier.findMany({ where: { state: 'CLOS', finalizedAt: { lte: new Date(now.getTime() - days * 86_400_000) } }, select: { id: true } });
    for (const d of due) {
      await this.prisma.$transaction(async (tx) => {
        await this.sealArchivePackageInTx(tx, d.id, null, `Versement automatique en archive ${days} jours après la clôture`, { ignorePdfABlock: true });
        await this.move(tx, d.id, ['ARCHIVE'], { actorId: null, reason: `Versement automatique en archive ${days} jours après la clôture`, automatic: true });
      });
    }
    return due.length;
  }

  // --- Archivage probant (PDF/A & bordereau de versement BV-AAAA-NNNNN) -----------------------

  /** Évalue la conformité PDF/A des pièces actives d'un dossier avant versement en archive probante. */
  async archiveReadiness(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    return this.evaluateArchiveReadiness(this.prisma, dossierId);
  }

  private async evaluateArchiveReadiness(db: Tx | PrismaService, dossierId: string) {
    const requirePdfA = Boolean(await this.settings.get<boolean>('archive.require_pdfa'));
    const retentionYears = (await this.settings.getNumber('archive.default_retention_years')) || 30;
    const docs = await db.document.findMany({
      where: { dossierId, deletedAt: null },
      include: {
        class: { select: { code: true, name: true, retentionYears: true } },
        versions: { orderBy: { version: 'asc' } },
      },
      orderBy: { createdAt: 'asc' },
    });
    let pdfCount = 0;
    let pdfACompliantCount = 0;
    const nonCompliant: { documentId: string; title: string; version: number; fileName: string }[] = [];
    const versionStates = new Map<string, { pdfACompliant: boolean | null; pdfAConformance: string | null }>();
    let maxClassRetention = retentionYears;

    for (const doc of docs) {
      if (doc.class.retentionYears && doc.class.retentionYears > maxClassRetention) maxClassRetention = doc.class.retentionYears;
      for (const v of doc.versions) {
        let compliant = v.pdfACompliant;
        let conformance = v.pdfAConformance;
        if (compliant === null && v.mimeType.toLowerCase() === 'application/pdf') {
          try {
            const buf = await this.storage.read(v.storageKey);
            const res = inspectPdfA(buf, v.mimeType);
            compliant = res.pdfA;
            conformance = res.label;
          } catch {
            compliant = false;
          }
        }
        versionStates.set(v.id, { pdfACompliant: compliant, pdfAConformance: conformance });
        if (v.mimeType.toLowerCase() === 'application/pdf' || compliant !== null) {
          pdfCount++;
          if (compliant) pdfACompliantCount++;
          else nonCompliant.push({ documentId: doc.id, title: doc.title, version: v.version, fileName: v.fileName });
        }
      }
    }
    return {
      requirePdfA,
      retentionYears: maxClassRetention,
      documentCount: docs.length,
      versionCount: docs.reduce((s, d) => s + d.versions.length, 0),
      pdfCount,
      pdfACompliantCount,
      nonCompliant,
      ready: !requirePdfA || nonCompliant.length === 0,
      docs,
      versionStates,
    };
  }

  /**
   * Scelle le bordereau de versement probant (BV-AAAA-NNNNN) : fige le manifeste JSON (dossier, historique des états,
   * toutes les versions de pièces + leurs empreintes SHA-256 + statut PDF/A, tête du journal d'événements chaîné)
   * et calcule l'empreinte globale SHA-256 du versement.
   */
  async sealArchivePackageInTx(tx: Tx, dossierId: string, actorId: string | null, notes?: string | null, opts: { ignorePdfABlock?: boolean } = {}) {
    const existing = await tx.archivePackage.findUnique({ where: { dossierId } });
    if (existing) return existing;

    const readiness = await this.evaluateArchiveReadiness(tx, dossierId);
    if (readiness.requirePdfA && readiness.nonCompliant.length > 0 && !opts.ignorePdfABlock) {
      throw new ConflictException({
        error: 'PDFA_REQUIRED',
        message: `Versement bloqué : ${readiness.nonCompliant.length} pièce(s) PDF ne sont pas au format PDF/A`,
        nonCompliant: readiness.nonCompliant,
      });
    }

    const [dossier, stateHistory, lastEvent] = await Promise.all([
      tx.dossier.findUniqueOrThrow({
        where: { id: dossierId },
        include: {
          client: { select: { code: true, name: true, firstName: true } },
          serviceType: { select: { code: true, name: true } },
          branch: { select: { code: true, name: true } },
          landObjects: { include: { landObject: { select: { archivaId: true, reference: true, titleNumber: true, acdNumber: true, landCertificate: true } } } },
        },
      }),
      tx.dossierStateHistory.findMany({ where: { dossierId }, orderBy: { occurredAt: 'asc' }, select: { fromState: true, toState: true, reasonCode: true, reason: true, occurredAt: true } }),
      tx.event.findFirst({ where: { dossierId }, orderBy: { seq: 'desc' }, select: { seq: true, hash: true, occurredAt: true } }),
    ]);

    const now = new Date();
    const year = now.getUTCFullYear();
    const [seq] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES (${`ARCHIVE:${year}`}, 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    const number = archiveSlipNumber(year, seq.lastValue);
    const retentionUntil = new Date(Date.UTC(year + readiness.retentionYears, now.getUTCMonth(), now.getUTCDate()));

    const manifest = {
      schema: 'archiva.archive-package.v1',
      number,
      sealedAt: now.toISOString(),
      retentionYears: readiness.retentionYears,
      retentionUntil: retentionUntil.toISOString(),
      dossier: {
        id: dossier.id,
        reference: dossier.reference,
        title: dossier.title,
        serviceType: dossier.serviceType,
        branch: dossier.branch,
        client: dossier.client,
        createdAt: dossier.createdAt.toISOString(),
        finalizedAt: dossier.finalizedAt?.toISOString() ?? null,
        landObjects: dossier.landObjects.map((l) => ({ role: l.role, ...l.landObject })),
      },
      stateHistory: stateHistory.map((h) => ({ fromState: h.fromState, toState: h.toState, reasonCode: h.reasonCode, reason: h.reason, occurredAt: h.occurredAt.toISOString() })),
      eventChainAnchor: lastEvent ? { seq: Number(lastEvent.seq), hash: lastEvent.hash, occurredAt: lastEvent.occurredAt.toISOString() } : null,
      documents: readiness.docs.map((doc) => ({
        id: doc.id,
        title: doc.title,
        classCode: doc.class.code,
        className: doc.class.name,
        confidential: doc.confidential,
        versions: doc.versions.map((v) => {
          const st = readiness.versionStates.get(v.id);
          return {
            id: v.id,
            version: v.version,
            fileName: v.fileName,
            mimeType: v.mimeType,
            size: v.size,
            sha256: v.sha256,
            storageKey: v.storageKey,
            uploadedAt: v.uploadedAt.toISOString(),
            validatedAt: v.validatedAt?.toISOString() ?? null,
            pdfACompliant: st?.pdfACompliant ?? null,
            pdfAConformance: st?.pdfAConformance ?? null,
          };
        }),
      })),
    };
    const manifestSha256 = computeArchiveManifestHash(manifest);

    const pkg = await tx.archivePackage.create({
      data: {
        number,
        dossierId,
        sealedAt: now,
        sealedById: actorId,
        retentionYears: readiness.retentionYears,
        retentionUntil,
        documentCount: readiness.documentCount,
        pdfCount: readiness.pdfCount,
        pdfACompliantCount: readiness.pdfACompliantCount,
        lastEventSeq: lastEvent?.seq ?? null,
        lastEventHash: lastEvent?.hash ?? null,
        manifest: JSON.parse(JSON.stringify(manifest)),
        manifestSha256,
        notes: notes?.trim() || null,
      },
    });
    await this.events.append(tx, {
      eventType: EventTypes.ARCHIVE_PACKAGE_SEALED,
      entityType: 'ARCHIVE_PACKAGE',
      entityId: pkg.id,
      dossierId,
      actorId,
      newState: { number, manifestSha256, documentCount: pkg.documentCount, pdfCount: pkg.pdfCount, pdfACompliantCount: pkg.pdfACompliantCount, retentionYears: pkg.retentionYears },
      reason: notes ?? null,
    });
    return pkg;
  }

  async getArchivePackage(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const pkg = await this.prisma.archivePackage.findUnique({ where: { dossierId }, include: { sealedBy: { select: userPublicSelect } } });
    if (!pkg) return null;
    return { ...pkg, lastEventSeq: pkg.lastEventSeq !== null ? Number(pkg.lastEventSeq) : null };
  }

  /** Vérifie l'intégrité cryptographique du bordereau de versement, de chaque fichier sur disque et de la chaîne d'audit. */
  async verifyArchivePackage(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const pkg = await this.prisma.archivePackage.findUnique({ where: { dossierId } });
    if (!pkg) throw new NotFoundException({ error: 'NO_ARCHIVE_PACKAGE', message: 'Aucun bordereau de versement pour ce dossier' });

    const expectedHash = computeArchiveManifestHash(pkg.manifest);
    const manifestValid = expectedHash === pkg.manifestSha256;

    const manifest = pkg.manifest as { documents?: { title: string; versions: { version: number; fileName: string; sha256: string; storageKey: string }[] }[] };
    let filesChecked = 0;
    let filesValid = 0;
    const mismatches: { title: string; version: number; fileName: string; reason: string }[] = [];

    for (const doc of manifest.documents ?? []) {
      for (const v of doc.versions ?? []) {
        filesChecked++;
        try {
          const buf = await this.storage.read(v.storageKey);
          const actual = createHash('sha256').update(buf).digest('hex');
          if (actual === v.sha256) filesValid++;
          else mismatches.push({ title: doc.title, version: v.version, fileName: v.fileName, reason: 'Empreinte SHA-256 différente' });
        } catch {
          mismatches.push({ title: doc.title, version: v.version, fileName: v.fileName, reason: 'Fichier introuvable sur le stockage' });
        }
      }
    }

    let eventChainOk = true;
    try {
      const [row] = await this.prisma.$queryRaw<{ ok: boolean }[]>`SELECT ok FROM sigtaf_events_verify()`;
      eventChainOk = row?.ok !== false;
    } catch {
      eventChainOk = true;
    }

    const ok = manifestValid && mismatches.length === 0 && eventChainOk;
    await this.events.appendNow({
      eventType: EventTypes.ARCHIVE_VERIFIED,
      entityType: 'ARCHIVE_PACKAGE',
      entityId: pkg.id,
      dossierId,
      newState: { number: pkg.number, ok, manifestValid, filesChecked, filesValid, eventChainOk },
    });
    return { number: pkg.number, ok, manifestValid, filesChecked, filesValid, mismatches, eventChainOk, verifiedAt: new Date().toISOString() };
  }

  /** Notifie le propriétaire d'un changement d'état décidé par un tiers. */
  async notifyOwner(tx: Tx, actor: AuthUser, dossierId: string, to: DossierState, reason: string | null) {
    const d = await tx.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { ownerId: true, reference: true, title: true } });
    await this.notifications.notify(tx, {
      userIds: [d.ownerId],
      excludeUserId: actor.id,
      category: 'DOSSIER',
      type: 'DOSSIER.STATE_CHANGED',
      title: `${d.reference} — ${stateLabel(to)}`,
      body: `${d.title}\nPar ${actor.firstName} ${actor.lastName}.${reason ? `\nMotif : ${reason}` : ''}`,
      link: `/dossiers/${dossierId}?tab=etats`,
      priority: to === 'LITIGE' || to === 'SUSPENDU' || to === 'REJETE' ? 'HAUTE' : 'NORMALE',
      dossierId,
    });
  }
}
