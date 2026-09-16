import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AssignmentRole, Prisma } from '@prisma/client';
import { PrismaService } from '../../common/prisma/prisma.service';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { BILLED_STATUSES } from '../finance/finance-rules';
import { ScopeService } from '../scope/scope.service';
import { TERMINAL_STATUSES } from '../workflow/assignment-transitions';
import { AiInsightsService } from './ai-insights.service';
import { median, round1, scoreCandidate } from './ai-stats';
import { LlmService, pseudonymize, restoreNames } from './llm.service';

const H = 3_600_000;
const D = 24 * H;
const num = (d: Prisma.Decimal | number | null | undefined) => (d === null || d === undefined ? 0 : Number(d));
const name = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}` : '—');
const fmt = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : '—');
const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} FCFA`;
const DISCLAIMER = 'Synthèse générée automatiquement à partir des données que vous êtes autorisé à consulter. Elle ne remplace ni la lecture du dossier ni une décision professionnelle.';
const STATUS_LABEL: Record<string, string> = { EN_QUALIFICATION: 'en qualification', EN_COURS: 'en cours', TERMINE: 'terminé', ANNULE: 'annulé' };
const isManagement = (level: string) => ['DIRECTION', 'DG', 'DGG', 'PDG'].includes(level);
const ROLE_PERMISSION: Record<AssignmentRole, string> = { EXECUTANT: 'workflow.execute', CONTROLEUR: 'workflow.control', VALIDEUR: 'workflow.validate', OBSERVATEUR: 'dossier.read', SUPPLEANT: 'workflow.execute' };

export interface SummarySection {
  title: string;
  lines: string[];
  tone?: 'info' | 'warning' | 'danger' | 'success';
}

/**
 * Assistance contextuelle (CDC §19) : résumé de dossier, suggestion d'affectation, préparation
 * de contrôle. Les réponses ne contiennent que des données visibles par l'utilisateur.
 */
@Injectable()
export class AiAssistService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly scope: ScopeService,
    private readonly insights: AiInsightsService,
    private readonly llm: LlmService,
  ) {}

  // --- Résumé de dossier ---------------------------------------------------------------

  async summary(user: AuthUser, dossierId: string, opts: { narrative?: boolean } = {}) {
    await this.scope.assertDossierAccess(user, dossierId);
    const now = new Date();
    const d = await this.prisma.dossier.findUniqueOrThrow({
      where: { id: dossierId },
      include: {
        client: { select: { name: true, firstName: true, phone: true } },
        serviceType: { select: { name: true, requiredDocumentClassCodes: true } },
        branch: { select: { name: true } },
        owner: { select: { firstName: true, lastName: true } },
        origin: { select: { code: true } },
        checklist: { select: { mandatory: true, checked: true } },
        steps: { orderBy: { position: 'asc' }, select: { id: true, position: true, name: true, status: true, dueAt: true, completedAt: true, responsible: { select: { firstName: true, lastName: true } }, assignments: { where: { active: true, status: { notIn: TERMINAL_STATUSES } }, select: { role: true, status: true, statusReason: true, dueAt: true, lastActivityAt: true, correctionCycles: true, user: { select: { firstName: true, lastName: true } } } } } },
        landObjects: { select: { landObject: { select: { reference: true, computedAreaSqm: true } } } },
      },
    });
    const canFinance = hasPermission(user, 'finance.read');
    const canConfidential = hasPermission(user, 'document.confidential');
    const [documents, observations, escalations, lastEvents, risks, idle, costs, anomalies, finance] = await Promise.all([
      this.prisma.document.findMany({ where: { dossierId, deletedAt: null, ...(canConfidential ? {} : { OR: [{ confidential: false }, { createdById: user.id }] }) }, select: { title: true, class: { select: { code: true, name: true } } } }),
      this.prisma.observation.findMany({ where: { dossierId, status: { in: ['OUVERTE', 'EN_CORRECTION', 'CORRIGEE'] } }, select: { code: true, severity: true, status: true, description: true, correctionDueAt: true } }),
      this.prisma.escalation.count({ where: { dossierId, resolvedAt: null } }),
      this.prisma.event.findMany({ where: { dossierId, eventType: { in: ['DOSSIER.QUALIFIED', 'STEP.COMPLETED', 'STEP.ACTIVATED', 'DECISION.CONTROL', 'DECISION.VALIDATION', 'ASSIGNMENT.REASSIGNED', 'INVOICE.ISSUED', 'PAYMENT.RECORDED', 'DOSSIER.CLOSED', 'DOSSIER.REOPENED'] } }, orderBy: { occurredAt: 'desc' }, take: 5, select: { eventType: true, occurredAt: true, newState: true } }),
      this.insights.delayRisks(user, { dossierId }),
      this.insights.inactivityAnomalies(user, { dossierId }),
      canFinance ? this.insights.costForecasts(user, { dossierId }) : Promise.resolve([]),
      this.insights.anomalies(user, { dossierId }),
      canFinance ? this.financeFacts(dossierId) : Promise.resolve(null),
    ]);

    const sections: SummarySection[] = [];
    const active = d.steps.find((s) => s.status === 'ACTIVE');
    const done = d.steps.filter((s) => s.status === 'TERMINEE').length;
    const executant = active?.assignments.find((a) => a.role === 'EXECUTANT');
    const situation = [
      `${d.serviceType.name} pour le client ${d.client.name}${d.client.firstName ? ` ${d.client.firstName}` : ''} (${d.branch.name}), dossier ${STATUS_LABEL[d.status]}, suivi par ${name(d.owner)}.`,
      d.steps.length ? `Avancement : ${done} étape(s) terminée(s) sur ${d.steps.length}${active ? ` ; étape en cours : ${active.position}. ${active.name} (responsable ${name(active.responsible)}${executant ? `, exécutant ${name(executant.user)} — ${executant.status.toLowerCase().replace('_', ' ')}` : ', aucun exécutant affecté'})` : ''}.` : 'Aucune étape de workflow.',
      d.dueAt ? `Échéance du dossier : ${fmt(d.dueAt)}${d.status === 'EN_COURS' && d.dueAt < now ? ' — dépassée' : ''}.` : 'Pas d’échéance fixée.',
    ];
    if (d.landReference || d.landObjects.length) situation.push(`Foncier : ${[d.landReference, ...d.landObjects.map((l) => `${l.landObject.reference}${l.landObject.computedAreaSqm ? ` (${num(l.landObject.computedAreaSqm).toLocaleString('fr-FR')} m²)` : ''}`)].filter(Boolean).join(', ')}.`);
    sections.push({ title: 'Situation', lines: situation, tone: 'info' });

    const attention: string[] = [];
    for (const r of risks) attention.push(r.overdue ? `Étape « ${r.step.name} » en retard depuis le ${fmt(r.dueAt)}.` : `Risque de retard ${r.probability} % sur « ${r.step.name} » (${r.factors.slice(1, 3).map((f) => f.label.toLowerCase()).join(', ') || 'selon l’historique'}) ; fin estimée le ${fmt(r.expectedEnd)}.`);
    for (const a of active?.assignments ?? []) if (a.status === 'BLOQUE') attention.push(`Tâche de ${name(a.user)} bloquée${a.statusReason ? ` : ${a.statusReason}` : ''}.`);
    for (const i of idle) attention.push(i.explanation);
    if (observations.length) attention.push(`${observations.length} observation(s) qualité non close(s) : ${observations.slice(0, 3).map((o) => `${o.code} (${o.severity.toLowerCase()}, ${o.status.toLowerCase().replace('_', ' ')})`).join(', ')}.`);
    const missingDocs = d.serviceType.requiredDocumentClassCodes.filter((c) => !documents.some((doc) => doc.class.code === c));
    if (missingDocs.length && d.status !== 'ANNULE') attention.push(`Pièces exigées pour la clôture non encore déposées : ${missingDocs.join(', ')}.`);
    const unchecked = d.checklist.filter((c) => c.mandatory && !c.checked).length;
    if (d.status === 'EN_QUALIFICATION' && unchecked) attention.push(`${unchecked} élément(s) obligatoire(s) de la checklist de qualification restant(s).`);
    if (escalations) attention.push(`${escalations} escalade(s) en cours.`);
    for (const c of costs) if (c.percent >= 90) attention.push(c.explanation);
    for (const a of anomalies) attention.push(`${a.title} : ${a.detail}`);
    sections.push({ title: 'Points d’attention', lines: attention.length ? attention : ['Aucun point bloquant détecté.'], tone: attention.length ? 'warning' : 'success' });

    if (finance) {
      sections.push({ title: 'Finances', lines: [`${finance.budget > 0 ? `Budget ${money(finance.budget)}` : 'Aucun budget défini'} · coût réel ${money(finance.cost)} (dont personnel ${money(finance.labor)}) · engagé restant ${money(finance.outstanding)}.`, `Facturé ${money(finance.billedHt)} HT · encaissé ${money(finance.collected)}${d.quotedPrice ? ` · devis ${money(num(d.quotedPrice))} HT` : ''}.`] });
    }
    if (lastEvents.length) sections.push({ title: 'Derniers faits marquants', lines: lastEvents.map((e) => `${fmt(e.occurredAt)} — ${EVENT_LABELS[e.eventType] ?? e.eventType}${stepName(e.newState)}`) });

    const next = this.nextAction(d.status, active, executant, risks[0], observations.length, missingDocs.length, unchecked);
    sections.push({ title: 'Prochaine action suggérée', lines: [next], tone: 'info' });

    const text = sections.map((s) => `${s.title}\n${s.lines.map((l) => `- ${l}`).join('\n')}`).join('\n\n');
    let narrative: string | null = null;
    const llmEnabled = await this.llm.enabled();
    if (opts.narrative && llmEnabled) {
      // Minimisation : clients et collaborateurs sont remplacés par des libellés neutres avant l'envoi.
      const people = [d.owner, ...d.steps.flatMap((st) => [st.responsible, ...st.assignments.map((x) => x.user)])].filter((u): u is { firstName: string; lastName: string } => !!u);
      const names = [`${d.client.name}${d.client.firstName ? ` ${d.client.firstName}` : ''}`, d.client.name, d.client.phone, ...people.map((u) => name(u))];
      const safe = pseudonymize(text, names);
      narrative = await this.llm.complete({
        purpose: 'DOSSIER_SUMMARY',
        dossierId,
        system: 'Tu es l’assistant d’un cabinet de géomètres-experts en Côte d’Ivoire. Rédige en français un résumé clair (5 à 8 phrases) pour un responsable, à partir UNIQUEMENT des faits fournis. Texte brut en un ou deux paragraphes : pas de titre, pas de Markdown, pas de listes. N’invente rien, ne donne aucun avis juridique ni décision professionnelle, conserve les montants, dates et libellés entre crochets tels quels.',
        prompt: `Faits du dossier ${d.reference} :\n\n${safe}`,
      });
      // Les noms ne quittent pas la plateforme : ils sont rétablis localement dans la réponse.
      if (narrative) narrative = restoreNames(narrative, names);
    }
    return { dossierId, reference: d.reference, generatedAt: now, sections, text, narrative, llm: { available: llmEnabled }, disclaimer: DISCLAIMER, risk: risks[0] ?? null };
  }

  private nextAction(status: string, active: { name: string } | undefined, executant: { status: string; user: { firstName: string; lastName: string } } | undefined, risk: { overdue: boolean; probability: number } | undefined, openObs: number, missingDocs: number, unchecked: number): string {
    if (status === 'EN_QUALIFICATION') return unchecked ? 'Compléter la checklist de qualification puis valider la qualification.' : 'Valider la qualification pour lancer la production.';
    if (status === 'TERMINE') return missingDocs ? 'Compléter l’archivage des pièces exigées.' : 'Vérifier la facturation et l’encaissement, puis archiver.';
    if (status === 'ANNULE') return 'Aucune action : dossier annulé.';
    if (!active) return 'Activer l’étape suivante du workflow.';
    if (!executant) return `Affecter un exécutant à l’étape « ${active.name} » (voir les suggestions).`;
    if (executant.status === 'BLOQUE') return `Lever le blocage de ${name(executant.user)} ou réaffecter l’étape.`;
    if (executant.status === 'OUVERT') return `Relancer ${name(executant.user)} : l’affectation n’a pas encore été prise en charge.`;
    if (executant.status === 'A_CONTROLER') return 'Réaliser le contrôle du travail soumis.';
    if (executant.status === 'EN_VALIDATION') return 'Valider ou rejeter le travail soumis.';
    if (executant.status === 'A_CORRIGER' || openObs) return 'Suivre la correction des observations qualité.';
    if (risk && (risk.overdue || risk.probability >= 60)) return `Faire un point d’avancement avec ${name(executant.user)} : l’échéance est ${risk.overdue ? 'dépassée' : 'menacée'}.`;
    return `Suivre l’avancement de ${name(executant.user)} sur « ${active.name} ».`;
  }

  private async financeFacts(dossierId: string) {
    const [lines, costs, time, invoices] = await Promise.all([
      this.prisma.budgetLine.findMany({ where: { dossierId }, select: { initialAmount: true, revisedAmount: true } }),
      this.prisma.costEntry.findMany({ where: { dossierId, cancelledAt: null }, select: { id: true, type: true, amount: true, engagementId: true } }),
      this.prisma.timeEntry.aggregate({ where: { dossierId, cancelledAt: null }, _sum: { cost: true } }),
      this.prisma.invoice.aggregate({ where: { dossierId, status: { in: BILLED_STATUSES } }, _sum: { subtotal: true, paidAmount: true } }),
    ]);
    const settled = new Map<string, number>();
    for (const c of costs) if (c.type === 'DEPENSE' && c.engagementId) settled.set(c.engagementId, (settled.get(c.engagementId) ?? 0) + num(c.amount));
    const spent = costs.filter((c) => c.type === 'DEPENSE').reduce((s, c) => s + num(c.amount), 0);
    const labor = num(time._sum.cost);
    return {
      budget: lines.reduce((s, l) => s + num(l.revisedAmount ?? l.initialAmount), 0),
      cost: spent + labor,
      labor,
      outstanding: costs.filter((c) => c.type === 'ENGAGEMENT').reduce((s, c) => s + Math.max(0, num(c.amount) - (settled.get(c.id) ?? 0)), 0),
      billedHt: num(invoices._sum.subtotal),
      collected: num(invoices._sum.paidAmount),
    };
  }

  // --- Suggestion d'affectation -------------------------------------------------------

  async suggestAssignees(user: AuthUser, dossierId: string, stepId: string, role: AssignmentRole) {
    await this.scope.assertDossierAccess(user, dossierId);
    if (!hasPermission(user, 'workflow.assign')) throw new ForbiddenException({ error: 'FORBIDDEN', message: 'Permission workflow.assign requise' });
    const step = await this.prisma.dossierStep.findFirst({ where: { id: stepId, dossierId }, select: { id: true, code: true, name: true, segregationOfDuties: true, dossier: { select: { serviceTypeId: true, branchId: true, orgUnitId: true } }, assignments: { where: { active: true, status: { notIn: TERMINAL_STATUSES } }, select: { userId: true, role: true } } } });
    if (!step) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Étape introuvable' });
    const permission = ROLE_PERMISSION[role];
    if (!permission) throw new BadRequestException({ error: 'INVALID_ROLE', message: 'Rôle inconnu' });

    const scope = await this.scope.forUser(user);
    const now = new Date();
    const candidates = await this.prisma.user.findMany({
      where: {
        deactivatedAt: null,
        ...(scope.global ? {} : { OR: [{ id: { in: scope.userIds } }, { branchId: step.dossier.branchId }] }),
        roles: { some: { role: { OR: [{ code: 'ADMIN' }, { permissions: { some: { permissionCode: permission } } }] } } },
      },
      select: { id: true, firstName: true, lastName: true, jobTitle: true, branchId: true, orgUnitId: true, lastLoginAt: true, hierarchyLevel: true, roles: { select: { role: { select: { code: true } } } } },
      take: 300,
    });
    // L'administrateur technique n'est proposé que s'il a aussi un rôle métier.
    const pool = candidates.filter((c) => c.roles.some((r) => r.role.code !== 'ADMIN'));
    const ids = pool.map((c) => c.id);
    const since = new Date(now.getTime() - 365 * D);
    const [history, controlled, controls, open, delegations] = await Promise.all([
      this.prisma.assignment.findMany({ where: { userId: { in: ids }, role, status: { in: ['VALIDE', 'TERMINE'] }, completedAt: { gte: since } }, select: { userId: true, completedAt: true, dueAt: true, step: { select: { code: true } }, dossier: { select: { serviceTypeId: true } } } }),
      // Pour un contrôleur, l'expérience se mesure aux contrôles réalisés.
      role === 'CONTROLEUR' ? this.prisma.control.findMany({ where: { controllerId: { in: ids }, completedAt: { gte: since }, cancelledAt: null }, select: { controllerId: true, step: { select: { code: true } }, dossier: { select: { serviceTypeId: true } } } }) : Promise.resolve([]),
      role === 'EXECUTANT' ? this.prisma.control.findMany({ where: { assignment: { userId: { in: ids } }, completedAt: { gte: since }, cancelledAt: null, result: { not: null } }, select: { result: true, assignment: { select: { userId: true } } } }) : Promise.resolve([]),
      this.prisma.assignment.findMany({ where: { userId: { in: ids }, active: true, status: { notIn: TERMINAL_STATUSES } }, select: { userId: true, status: true, dueAt: true } }),
      this.prisma.delegation.findMany({ where: { fromUserId: { in: ids }, revokedAt: null, startsAt: { lte: now }, endsAt: { gte: now } }, select: { fromUserId: true, endsAt: true } }),
    ]);
    const openCount = pool.filter((c) => !isManagement(c.hierarchyLevel)).map((c) => open.filter((o) => o.userId === c.id).length);
    const teamLoad = median(openCount) ?? 0;

    const results = pool.map((c) => {
      const excluded: string | null =
        step.assignments.some((a) => a.userId === c.id && a.role === role)
          ? 'Déjà affecté(e) avec ce rôle sur l’étape'
          : step.segregationOfDuties && role !== 'EXECUTANT' && role !== 'OBSERVATEUR' && step.assignments.some((a) => a.userId === c.id && a.role === 'EXECUTANT')
            ? 'Séparation des fonctions : exécutant de cette étape'
            : step.segregationOfDuties && role === 'EXECUTANT' && step.assignments.some((a) => a.userId === c.id && (a.role === 'CONTROLEUR' || a.role === 'VALIDEUR'))
              ? 'Séparation des fonctions : contrôleur ou valideur de cette étape'
              : null;
      const mine = history.filter((h) => h.userId === c.id);
      const same = role === 'CONTROLEUR' ? controlled.filter((k) => k.controllerId === c.id && k.step.code === step.code) : mine.filter((h) => h.step.code === step.code);
      const withDue = mine.filter((h) => h.dueAt);
      const myControls = controls.filter((k) => k.assignment.userId === c.id);
      const myOpen = open.filter((o) => o.userId === c.id);
      const stats = {
        sameStep: same.length,
        sameService: same.filter((h) => h.dossier.serviceTypeId === step.dossier.serviceTypeId).length,
        onTimeRate: withDue.length >= 3 ? withDue.filter((h) => h.completedAt! <= h.dueAt!).length / withDue.length : null,
        nonConformRate: myControls.length >= 3 ? myControls.filter((k) => k.result === 'NON_CONFORME').length / myControls.length : null,
        openTasks: myOpen.length,
        overdueTasks: myOpen.filter((o) => o.dueAt && o.dueAt < now).length,
        blockedTasks: myOpen.filter((o) => o.status === 'BLOQUE').length,
        dueSoonTasks: myOpen.filter((o) => o.dueAt && o.dueAt >= now && o.dueAt.getTime() - now.getTime() < 7 * D).length,
        daysSinceLogin: c.lastLoginAt ? (now.getTime() - c.lastLoginAt.getTime()) / D : null,
        absent: delegations.some((dl) => dl.fromUserId === c.id),
        sameBranch: c.branchId === step.dossier.branchId,
        sameUnit: c.orgUnitId === step.dossier.orgUnitId,
        management: (role === 'EXECUTANT' || role === 'CONTROLEUR') && isManagement(c.hierarchyLevel),
      };
      const s = scoreCandidate(stats, teamLoad);
      return { user: { id: c.id, firstName: c.firstName, lastName: c.lastName, jobTitle: c.jobTitle }, excluded, ...s, stats: { ...stats, onTimeRate: stats.onTimeRate === null ? null : round1(stats.onTimeRate * 100), nonConformRate: stats.nonConformRate === null ? null : round1(stats.nonConformRate * 100), daysSinceLogin: stats.daysSinceLogin === null ? null : round1(stats.daysSinceLogin) } };
    });
    const eligible = results.filter((r) => !r.excluded).sort((a, b) => b.score - a.score);
    return {
      step: { id: step.id, name: step.name },
      role,
      teamLoad: round1(teamLoad),
      suggestions: eligible.slice(0, 5).map((r, i) => ({ rank: i + 1, ...r })),
      excluded: results.filter((r) => r.excluded).map((r) => ({ user: r.user, reason: r.excluded })),
      method: 'Score sur 100 : compétence (45 : expérience de l’étape et de la prestation, respect des délais, conformité), charge (25), disponibilité (20 : retards, échéances proches, absence, connexion), proximité (10 : succursale, unité) ; profils d’encadrement minorés d’un quart pour l’exécution et le contrôle.',
      disclaimer: 'Suggestion d’aide à l’affectation : le choix final revient au responsable.',
    };
  }

  // --- Préparation de contrôle --------------------------------------------------------

  async controlAssistant(user: AuthUser, controlId: string) {
    const control = await this.prisma.control.findUnique({
      where: { id: controlId },
      select: {
        id: true, cycle: true, startedAt: true, dossierId: true, checklistId: true, controllerId: true,
        step: { select: { id: true, code: true, name: true } },
        assignment: { select: { id: true, submittedAt: true, userId: true, user: { select: { firstName: true, lastName: true } } } },
        dossier: { select: { serviceTypeId: true, areaSqm: true, serviceType: { select: { name: true, requiredDocumentClassCodes: true } } } },
        items: { select: { label: true, result: true } },
      },
    });
    if (!control) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Contrôle introuvable' });
    await this.scope.assertDossierAccess(user, control.dossierId);
    const since = new Date(Date.now() - 365 * D);
    // Contrôles comparables : même checklist, ou même étape sur la même prestation.
    const comparable: Prisma.ControlWhereInput[] = [{ step: { code: control.step.code }, dossier: { serviceTypeId: control.dossier.serviceTypeId } }];
    if (control.checklistId) comparable.push({ checklistId: control.checklistId });

    const [failed, totalItems, executorControls, executorObservations, openObservations, previousControl, docs, anomalies] = await Promise.all([
      this.prisma.controlItem.groupBy({ by: ['label'], where: { result: 'NON_CONFORME', control: { completedAt: { gte: since }, cancelledAt: null, OR: comparable } }, _count: { _all: true }, orderBy: { _count: { label: 'desc' } }, take: 8 }),
      this.prisma.controlItem.groupBy({ by: ['label'], where: { result: { in: ['CONFORME', 'NON_CONFORME'] }, control: { completedAt: { gte: since }, cancelledAt: null, OR: comparable } }, _count: { _all: true } }),
      this.prisma.control.findMany({ where: { assignment: { userId: control.assignment.userId }, completedAt: { gte: since }, cancelledAt: null, result: { not: null }, id: { not: control.id } }, select: { result: true } }),
      this.prisma.observation.findMany({ where: { control: { assignment: { userId: control.assignment.userId } }, raisedAt: { gte: since }, dossierId: { not: control.dossierId } }, orderBy: { raisedAt: 'desc' }, take: 5, select: { code: true, severity: true, description: true, raisedAt: true } }),
      this.prisma.observation.findMany({ where: { dossierId: control.dossierId, stepId: control.step.id, status: { in: ['OUVERTE', 'EN_CORRECTION', 'CORRIGEE'] } }, select: { id: true, code: true, severity: true, status: true, description: true } }),
      this.prisma.control.findFirst({ where: { assignmentId: control.assignment.id, id: { not: control.id }, completedAt: { not: null } }, orderBy: { completedAt: 'desc' }, select: { completedAt: true, result: true, cycle: true } }),
      this.prisma.document.findMany({ where: { dossierId: control.dossierId, deletedAt: null }, select: { title: true, class: { select: { code: true, name: true } }, stepId: true, versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true, uploadedAt: true, validatedAt: true } } } }),
      this.insights.anomalies(user, { dossierId: control.dossierId }),
    ]);

    const totals = new Map(totalItems.map((t) => [t.label, t._count._all]));
    const frequentFailures = failed
      .map((f) => ({ label: f.label, failures: f._count._all, checks: totals.get(f.label) ?? f._count._all, rate: round1((f._count._all / Math.max(1, totals.get(f.label) ?? f._count._all)) * 100) }))
      .filter((f) => f.checks >= 2)
      .sort((a, b) => b.rate - a.rate || b.failures - a.failures)
      .slice(0, 5);
    const ncRate = executorControls.length ? round1((executorControls.filter((c) => c.result === 'NON_CONFORME').length / executorControls.length) * 100) : null;
    const newDocs = docs.filter((doc) => doc.versions[0] && previousControl?.completedAt && doc.versions[0].uploadedAt > previousControl.completedAt);
    const stepDocs = docs.filter((doc) => doc.stepId === control.step.id);
    const missing = control.dossier.serviceType.requiredDocumentClassCodes.filter((c) => !docs.some((doc) => doc.class.code === c));

    const focus: { point: string; reason: string }[] = [];
    for (const o of openObservations) focus.push({ point: `Vérifier la correction de ${o.code}`, reason: `${o.severity.toLowerCase()} — ${o.description.slice(0, 140)} (${o.status.toLowerCase().replace('_', ' ')})` });
    for (const f of frequentFailures.slice(0, 3)) {
      const item = control.items.find((i) => i.label === f.label);
      focus.push({ point: f.label, reason: `non conforme dans ${f.rate} % des contrôles comparables (${f.failures}/${f.checks})${item && item.result !== 'NON_VERIFIE' ? ` — déjà évalué : ${item.result.toLowerCase()}` : ''}` });
    }
    if (ncRate !== null && ncRate >= 40) focus.push({ point: 'Relecture approfondie', reason: `${name(control.assignment.user)} : ${ncRate} % de contrôles non conformes sur 12 mois (${executorControls.length} contrôles)` });
    for (const a of anomalies) focus.push({ point: a.title, reason: a.detail });
    if (missing.length) focus.push({ point: 'Pièces exigées manquantes', reason: `Classes attendues pour la clôture : ${missing.join(', ')}` });
    if (control.cycle > 1 && newDocs.length) focus.push({ point: 'Nouvelles versions depuis le dernier contrôle', reason: newDocs.map((d) => `${d.title} (v${d.versions[0].version})`).join(', ') });

    return {
      controlId: control.id,
      cycle: control.cycle,
      executor: { name: name(control.assignment.user), controls: executorControls.length, nonConformRate: ncRate, recentObservations: executorObservations.map((o) => ({ code: o.code, severity: o.severity, description: o.description.slice(0, 200), raisedAt: o.raisedAt })) },
      submittedAt: control.assignment.submittedAt,
      waitingHours: control.assignment.submittedAt ? round1((Date.now() - control.assignment.submittedAt.getTime()) / H) : null,
      previousControl,
      frequentFailures,
      openObservations,
      documents: { step: stepDocs.map((d) => ({ title: d.title, className: d.class.name, version: d.versions[0]?.version ?? 0, validated: !!d.versions[0]?.validatedAt })), newSincePrevious: newDocs.map((d) => d.title), missingClasses: missing },
      focus,
      disclaimer: 'Aide à la préparation : la décision de conformité reste celle du contrôleur.',
    };
  }
}

const EVENT_LABELS: Record<string, string> = {
  'DOSSIER.QUALIFIED': 'qualification validée',
  'STEP.COMPLETED': 'étape terminée',
  'STEP.ACTIVATED': 'étape activée',
  'DECISION.CONTROL': 'décision de contrôle',
  'DECISION.VALIDATION': 'décision de validation',
  'ASSIGNMENT.REASSIGNED': 'réaffectation',
  'INVOICE.ISSUED': 'facture émise',
  'PAYMENT.RECORDED': 'règlement reçu',
  'DOSSIER.CLOSED': 'dossier clôturé',
  'DOSSIER.REOPENED': 'dossier réouvert',
};

function stepName(state: Prisma.JsonValue | null): string {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return '';
  const s = state as Record<string, unknown>;
  const label = s.stepName ?? s.name ?? s.number ?? s.result;
  return typeof label === 'string' ? ` (${label})` : '';
}
