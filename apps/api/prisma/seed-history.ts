/* eslint-disable no-console */
/**
 * Historique de démonstration pour le reporting (L7) : environ 110 dossiers clôturés sur les
 * 12 derniers mois, répartis entre le siège et les succursales, avec étapes, travaux, contrôles,
 * blocages, temps, dépenses, factures et règlements. Génération déterministe (même graine,
 * même jeu de données) ; ignorée si un historique de plus de 60 jours existe déjà.
 */
import { OriginCode, Prisma, PrismaClient } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const H = 3_600_000;
const D = 24 * H;
const TAX = 18;

export interface HistoryContext {
  domain: string;
  ids: Record<string, string>;
  branches: Record<'SG' | 'YAM' | 'BKE', string>;
  units: Record<'TOPO' | 'FONC' | 'DC' | 'YAM' | 'BKE', string>;
  clients: string[];
  partnerId: string;
  referrerId: string;
}

/** Générateur pseudo-aléatoire à graine fixe (mulberry32). */
function prng(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ (t + t);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return {
    next,
    between: (min: number, max: number) => min + (max - min) * next(),
    int: (min: number, max: number) => Math.floor(min + (max - min + 1) * next()),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
    weighted: <T>(xs: readonly [T, number][]) => {
      let r = next() * xs.reduce((s, [, w]) => s + w, 0);
      for (const [x, w] of xs) if ((r -= w) <= 0) return x;
      return xs[xs.length - 1][0];
    },
  };
}

const PRICES: Record<string, [number, number]> = {
  LEVE_TOPO: [250_000, 450_000],
  BORNAGE: [350_000, 700_000],
  MORCELLEMENT: [900_000, 1_800_000],
  LOTISSEMENT: [4_000_000, 9_000_000],
  IMMATRICULATION: [1_200_000, 2_500_000],
  ACD: [800_000, 1_500_000],
  CERTIFICAT_FONCIER: [600_000, 1_200_000],
};
const TITLES: Record<string, string> = {
  LEVE_TOPO: 'Levé topographique',
  BORNAGE: 'Bornage',
  MORCELLEMENT: 'Morcellement',
  LOTISSEMENT: 'Lotissement',
  IMMATRICULATION: 'Immatriculation foncière',
  ACD: 'Dossier technique ACD',
  CERTIFICAT_FONCIER: 'Délimitation pour certificat foncier',
};
const PLACES: Record<'SG' | 'YAM' | 'BKE', [string, string, string, string, number, number][]> = {
  SG: [
    ['District autonome d’Abidjan', 'Abidjan', 'Cocody', 'Angré', 5.395, -3.988],
    ['District autonome d’Abidjan', 'Abidjan', 'Cocody', 'Riviera 3', 5.37, -3.96],
    ['District autonome d’Abidjan', 'Abidjan', 'Yopougon', 'Niangon', 5.33, -4.09],
    ['District autonome d’Abidjan', 'Abidjan', 'Bingerville', 'Akandjé', 5.36, -3.9],
    ['District autonome d’Abidjan', 'Abidjan', 'Songon', 'Songon-Agban', 5.32, -4.26],
    ['Agnéby-Tiassa', 'Tiassalé', 'Tiassalé', 'Tiassalé', 5.9, -4.83],
    ['Grands-Ponts', 'Dabou', 'Dabou', 'Lopou', 5.32, -4.38],
  ],
  YAM: [
    ['District autonome de Yamoussoukro', 'Yamoussoukro', 'Yamoussoukro', 'Morofé', 6.82, -5.277],
    ['District autonome de Yamoussoukro', 'Yamoussoukro', 'Yamoussoukro', 'Habitat', 6.81, -5.26],
    ['Bélier', 'Toumodi', 'Toumodi', 'Toumodi', 6.55, -5.02],
  ],
  BKE: [
    ['Gbêkê', 'Bouaké', 'Bouaké', 'Air France 1', 7.69, -5.03],
    ['Gbêkê', 'Bouaké', 'Bouaké', 'Kennedy', 7.7, -5.01],
    ['Gbêkê', 'Béoumi', 'Béoumi', 'Béoumi', 7.67, -5.57],
  ],
};
const BLOCK_REASONS = ['Accès au terrain refusé par un riverain', 'Pièce foncière manquante (extrait topographique)', 'Contestation de limite en cours de médiation', 'Intempéries : terrain inaccessible', 'Attente de l’avis du service du cadastre'];
const NC_COMMENTS = ['Écart de fermeture supérieur à la tolérance', 'Plan incomplet : cartouche et échelle manquants', 'Coordonnées de bornes non rattachées au réseau', 'Superficie calculée incohérente avec le PV', 'Signature du riverain manquante sur le PV de bornage'];
const CHANNELS = ['Visite au cabinet', 'Appel téléphonique', 'WhatsApp', 'Courrier'];

export async function seedHistory(prisma: PrismaClient, ctx: HistoryContext): Promise<void> {
  const now = Date.now();
  if ((await prisma.dossier.count({ where: { createdAt: { lt: new Date(now - 60 * D) } } })) > 0) {
    console.log('→ Historique de démonstration déjà présent, aucun ajout.');
    return;
  }
  console.log('→ Historique de démonstration (12 mois, reporting)');
  const r = prng(20260918);
  const u = (login: string) => ctx.ids[`${login}@${ctx.domain}`];
  const services = await prisma.serviceType.findMany({
    where: { code: { in: Object.keys(PRICES) } },
    include: { checklistItems: { orderBy: { position: 'asc' } }, workflowTemplate: { include: { steps: { orderBy: { position: 'asc' } } } } },
  });
  const byCode = new Map(services.map((s) => [s.code, s]));
  const categories = new Map((await prisma.costCategory.findMany()).map((c) => [c.code, c.id]));
  const users = await prisma.user.findMany({ where: { id: { in: Object.values(ctx.ids) } }, select: { id: true, hourlyCost: true } });
  const hourly = new Map(users.map((x) => [x.id, Number(x.hourlyCost ?? 5000)]));
  const controller = u('controle');
  const expert = u('expert');
  const admin = u('admin') ?? Object.values(ctx.ids)[0];

  // Équipes : propriétaire du dossier, exécutants possibles, biais de délai (1 = dans les temps en moyenne).
  const TEAMS = {
    SG_TOPO: { branch: 'SG' as const, unit: ctx.units.TOPO, owner: u('chef.topo'), agents: [u('agent1'), u('agent2')], services: ['LEVE_TOPO', 'BORNAGE', 'MORCELLEMENT', 'LOTISSEMENT'], pace: 0.85 },
    SG_FONC: { branch: 'SG' as const, unit: ctx.units.FONC, owner: u('chef.foncier'), agents: [u('agent3')], services: ['IMMATRICULATION', 'ACD', 'CERTIFICAT_FONCIER', 'MORCELLEMENT'], pace: 0.95 },
    YAM: { branch: 'YAM' as const, unit: ctx.units.YAM, owner: u('resp.yam'), agents: [u('agent.yam')], services: ['BORNAGE', 'LEVE_TOPO', 'CERTIFICAT_FONCIER', 'ACD'], pace: 1.12 },
    BKE: { branch: 'BKE' as const, unit: ctx.units.BKE, owner: u('resp.bke'), agents: [u('agent2')], services: ['BORNAGE', 'CERTIFICAT_FONCIER', 'LEVE_TOPO'], pace: 1.05 },
  };
  type TeamKey = keyof typeof TEAMS;

  let created = 0;
  for (let month = 12; month >= 1; month--) {
    // Activité croissante : de 6 à 12 dossiers par mois.
    const count = 6 + Math.round((12 - month) * 0.55) + r.int(0, 1);
    // Amélioration progressive des délais au fil de l'année.
    const learning = 1 + (month / 12) * 0.22;
    for (let i = 0; i < count; i++) {
      const teamKey = r.weighted<TeamKey>([['SG_TOPO', 40], ['SG_FONC', 22], ['YAM', 24], ['BKE', 14]]);
      const team = TEAMS[teamKey];
      const svc = byCode.get(r.pick(team.services));
      if (!svc?.workflowTemplate) continue;
      const createdAt = new Date(now - month * 30 * D + r.between(0, 29) * D);
      const agent = r.pick(team.agents);
      const agentPace = agent === u('agent2') ? 0.9 : agent === u('agent.yam') ? 1.08 : 1;
      const cancelled = r.next() < 0.04;

      // Chronologie : qualification puis étapes successives, durée = SLA × facteur.
      let t = createdAt.getTime() + r.between(4, 72) * H;
      const qualifiedAt = new Date(t);
      const steps = svc.workflowTemplate.steps.map((s) => {
        const sla = s.slaHours ?? 72;
        const activatedAt = new Date(t);
        const duration = sla * team.pace * agentPace * learning * r.between(0.45, 1.3);
        const blocked = r.next() < 0.07;
        const cycles = s.requiresControl ? r.weighted([[0, 62], [1, 30], [2, 8]]) : 0;
        t += (duration + (blocked ? r.between(24, 96) : 0) + cycles * r.between(6, 20)) * H;
        const completedAt = new Date(t);
        t += r.between(1, 10) * H;
        return { tpl: s, activatedAt, dueAt: new Date(activatedAt.getTime() + sla * H), completedAt, blocked, cycles };
      });
      const closedAt = new Date(t);
      if (closedAt.getTime() > now - D) continue;
      const lastStep = cancelled ? r.int(1, steps.length) : steps.length;
      const endAt = cancelled ? steps[lastStep - 1].activatedAt : closedAt;

      const year = createdAt.getUTCFullYear();
      const seq = await prisma.dossierSequence.upsert({ where: { branchId_year: { branchId: ctx.branches[team.branch], year } }, create: { branchId: ctx.branches[team.branch], year, lastValue: 1 }, update: { lastValue: { increment: 1 } } });
      const reference = `SIG-${team.branch}-${year}-${String(seq.lastValue).padStart(5, '0')}`;
      const place = r.pick(PLACES[team.branch]);
      const [pmin, pmax] = PRICES[svc.code];
      const price = Math.round(r.between(pmin, pmax) / 5000) * 5000;
      const client = r.pick(ctx.clients);
      const originCode = r.weighted<OriginCode>(
        team.branch === 'SG'
          ? [['CLIENT', 35], ['RECOMMANDATION', 20], ['PARTENAIRE', 15], ['APPORTEUR', 14], ['SIEGE', 12], ['INTERNE', 4]]
          : [['CLIENT', 32], ['SUCCURSALE', 30], ['RECOMMANDATION', 22], ['PARTENAIRE', 8], ['APPORTEUR', 8]],
      );
      const origin: Prisma.DossierOriginUncheckedCreateWithoutDossierInput = {
        code: originCode,
        occurredAt: createdAt,
        ...(originCode === 'CLIENT' && { channel: r.pick(CHANNELS) }),
        ...(originCode === 'RECOMMANDATION' && { recommendedByName: r.pick(['M. Aké Kouadio', 'Mme N’Dri Affoué', 'Étude Me Kacou', 'M. Soro Lacina']), relationship: r.pick(['Ancien client', 'Voisin', 'Parent']) }),
        ...(originCode === 'PARTENAIRE' && { partnerId: ctx.partnerId, partnerReference: `CONV-2025-07/H${created + 1}` }),
        ...(originCode === 'APPORTEUR' && { referrerId: ctx.referrerId, referrerReference: `NG-${year}-${100 + created}` }),
        ...(originCode === 'SIEGE' && { originOrgUnitId: ctx.units.DC, initiatorUserId: u('commercial'), channel: 'Prospection commerciale' }),
        ...(originCode === 'INTERNE' && { originOrgUnitId: ctx.units.DC, initiatorUserId: u('dir.technique') }),
        ...(originCode === 'SUCCURSALE' && { originBranchId: ctx.branches[team.branch], initiatorUserId: team.owner }),
      };

      const dossier = await prisma.dossier.create({
        data: {
          reference,
          title: `${TITLES[svc.code]} — ${place[3]}`,
          status: cancelled ? 'ANNULE' : 'TERMINE',
          priority: r.weighted([['NORMALE', 70], ['HAUTE', 22], ['CRITIQUE', 4], ['BASSE', 4]]),
          urgent: r.next() < 0.06,
          clientId: client,
          serviceTypeId: svc.id,
          branchId: ctx.branches[team.branch],
          orgUnitId: team.unit,
          ownerId: team.owner,
          createdById: team.owner,
          region: place[0],
          department: place[1],
          district: place[2],
          locality: place[3],
          latitude: place[4] + r.between(-0.02, 0.02),
          longitude: place[5] + r.between(-0.02, 0.02),
          areaSqm: Math.round(r.between(400, svc.code === 'LOTISSEMENT' ? 80_000 : 6_000)),
          quotedPrice: price,
          estimatedDelayDays: svc.defaultSlaDays,
          dueAt: new Date(createdAt.getTime() + (svc.defaultSlaDays ?? 30) * D),
          qualifiedAt,
          qualifiedById: team.owner,
          closedAt: cancelled ? null : closedAt,
          cancelledAt: cancelled ? endAt : null,
          cancelReason: cancelled ? r.pick(['Projet abandonné par le client', 'Litige foncier : dossier suspendu à la demande du client', 'Doublon avec un dossier existant']) : null,
          createdAt,
          lastActivityAt: endAt,
          origin: { create: origin },
          checklist: { create: svc.checklistItems.map((c) => ({ label: c.label, mandatory: c.mandatory, position: c.position, checked: true, checkedById: team.owner, checkedAt: qualifiedAt })) },
          steps: {
            create: steps.map((s, idx) => {
              const pos = idx + 1;
              const done = !cancelled || pos < lastStep;
              const reached = !cancelled || pos <= lastStep;
              return {
                templateStepId: s.tpl.id,
                position: pos,
                code: s.tpl.code,
                name: s.tpl.name,
                slaHours: s.tpl.slaHours,
                requiresControl: s.tpl.requiresControl,
                requiresValidation: s.tpl.requiresValidation,
                segregationOfDuties: s.tpl.segregationOfDuties,
                status: done ? 'TERMINEE' : 'ANNULEE',
                responsibleId: reached ? team.owner : null,
                activatedAt: reached ? s.activatedAt : null,
                dueAt: reached ? s.dueAt : null,
                completedAt: done ? s.completedAt : null,
              };
            }),
          },
        },
        include: { steps: { orderBy: { position: 'asc' } } },
      });
      await prisma.event.create({ data: { eventType: 'DOSSIER.CREATED', entityType: 'DOSSIER', entityId: dossier.id, dossierId: dossier.id, actorId: team.owner, newState: { reference, title: dossier.title, origin: { code: originCode }, seed: 'history' } } });
      created++;

      for (const [idx, step] of dossier.steps.entries()) {
        const plan = steps[idx];
        if (step.status !== 'TERMINEE') continue;
        const t0 = plan.activatedAt.getTime();
        const t1 = plan.completedAt.getTime();
        const history: Prisma.StatusHistoryCreateWithoutAssignmentInput[] = [
          { toStatus: 'OUVERT', actorId: team.owner, occurredAt: plan.activatedAt },
          { fromStatus: 'OUVERT', toStatus: 'RECU', actorId: agent, occurredAt: new Date(t0 + H) },
          { fromStatus: 'RECU', toStatus: 'EN_COURS', actorId: agent, occurredAt: new Date(t0 + 2 * H) },
        ];
        if (plan.blocked) {
          const at = t0 + (t1 - t0) * 0.3;
          history.push({ fromStatus: 'EN_COURS', toStatus: 'BLOQUE', actorId: agent, occurredAt: new Date(at), reason: r.pick(BLOCK_REASONS) });
          history.push({ fromStatus: 'BLOQUE', toStatus: 'EN_COURS', actorId: agent, occurredAt: new Date(at + (t1 - at) * 0.4), reason: 'Blocage levé' });
        }
        history.push({ fromStatus: 'EN_COURS', toStatus: 'TERMINE', actorId: agent, occurredAt: plan.completedAt });
        const assignment = await prisma.assignment.create({
          data: {
            dossierId: dossier.id,
            stepId: step.id,
            userId: agent,
            role: 'EXECUTANT',
            status: 'TERMINE',
            active: false,
            assignedById: team.owner,
            correctionCycles: plan.cycles,
            createdAt: plan.activatedAt,
            receivedAt: new Date(t0 + H),
            acknowledgedAt: new Date(t0 + H),
            startedAt: new Date(t0 + 2 * H),
            submittedAt: new Date(t1 - 4 * H),
            controlledAt: step.requiresControl ? new Date(t1 - 2 * H) : null,
            validatedAt: step.requiresValidation ? new Date(t1 - H) : null,
            completedAt: plan.completedAt,
            endedAt: plan.completedAt,
            dueAt: plan.dueAt,
            lastActivityAt: plan.completedAt,
            statusHistory: { create: history },
          },
        });
        // Contrôles : un par cycle ; les premiers non conformes, le dernier conforme.
        if (step.requiresControl) {
          for (let c = 1; c <= plan.cycles + 1; c++) {
            const at = new Date(t0 + ((t1 - t0) * (0.5 + (0.45 * c) / (plan.cycles + 1))));
            const ok = c === plan.cycles + 1;
            await prisma.control.create({ data: { dossierId: dossier.id, stepId: step.id, assignmentId: assignment.id, cycle: c, controllerId: controller, status: 'TERMINE', result: ok ? 'CONFORME' : 'NON_CONFORME', comment: ok ? 'Travail conforme' : r.pick(NC_COMMENTS), startedAt: new Date(at.getTime() - 3 * H), completedAt: at } });
          }
        }
        if (step.requiresValidation) {
          await prisma.stepDecision.create({ data: { dossierId: dossier.id, stepId: step.id, assignmentId: assignment.id, type: 'VALIDATION', result: 'VALIDE', actorId: expert, cycle: plan.cycles + 1, decidedAt: new Date(t1 - H), comment: 'Validé' } });
        }
        const hours = Math.round(Math.min(40, Math.max(2, ((t1 - t0) / H) * r.between(0.12, 0.3))) * 2) / 2;
        const rate = hourly.get(agent) ?? 5000;
        await prisma.timeEntry.create({ data: { dossierId: dossier.id, stepId: step.id, assignmentId: assignment.id, userId: agent, workDate: new Date(new Date(t1).toISOString().slice(0, 10)), hours, hourlyCost: rate, cost: hours * rate, description: step.name, createdById: agent, createdAt: plan.completedAt } });
      }

      // Dépenses directes : terrain, transport, formalités.
      const expenseShare = r.between(0.08, 0.3);
      for (const [code, share] of [['TERRAIN', 0.5], ['TRANSPORT', 0.3], ['ADMINISTRATIF', 0.2]] as const) {
        if (r.next() < 0.25) continue;
        const amount = Math.round((price * expenseShare * share) / 500) * 500;
        if (amount <= 0) continue;
        const at = new Date(createdAt.getTime() + (endAt.getTime() - createdAt.getTime()) * r.between(0.2, 0.9));
        await prisma.costEntry.create({ data: { dossierId: dossier.id, categoryId: categories.get(code)!, type: 'DEPENSE', label: code === 'TERRAIN' ? 'Mission terrain' : code === 'TRANSPORT' ? 'Carburant et véhicule' : 'Frais de formalités', amount, incurredAt: at, createdById: team.owner, createdAt: at } });
      }

      if (cancelled) continue;
      // Facturation à la clôture ; la plupart des factures sont réglées.
      const issuedAt = new Date(Math.min(now - H, closedAt.getTime() + r.between(0, 3) * D));
      const issuedYear = issuedAt.getUTCFullYear();
      const [inv] = await prisma.$queryRaw<{ lastValue: number }[]>`INSERT INTO invoice_sequences (year, "lastValue") VALUES (${issuedYear}, 1) ON CONFLICT (year) DO UPDATE SET "lastValue" = invoice_sequences."lastValue" + 1 RETURNING "lastValue"`;
      const tax = Math.round(price * TAX) / 100;
      const total = price + tax;
      const payState = r.weighted([['PAYEE', 78], ['PARTIELLEMENT_PAYEE', 8], ['EMISE', 14]] as const);
      const paidAt = new Date(Math.min(now - H, issuedAt.getTime() + r.between(5, 60) * D));
      const paid = payState === 'PAYEE' ? total : payState === 'PARTIELLEMENT_PAYEE' ? Math.round(total * 0.5) : 0;
      await prisma.invoice.create({
        data: {
          number: `FAC-${issuedYear}-${String(inv.lastValue).padStart(5, '0')}`,
          dossierId: dossier.id,
          clientId: client,
          status: paid <= 0 ? 'EMISE' : payState,
          subtotal: price,
          taxRate: TAX,
          taxAmount: tax,
          total,
          paidAmount: paid,
          issuedAt,
          dueAt: new Date(issuedAt.getTime() + 30 * D),
          createdById: admin,
          createdAt: issuedAt,
          lines: { create: [{ position: 1, label: `${TITLES[svc.code]} — ${reference}`, quantity: 1, unitPrice: price, amount: price }] },
          payments: paid > 0 ? { create: [{ amount: paid, paidAt, method: r.pick(['VIREMENT', 'MOBILE_MONEY', 'CHEQUE', 'ESPECES'] as const), reference: `REG-${reference}`, recordedById: u('compta') ?? admin, createdAt: paidAt }] } : undefined,
        },
      });
    }
  }
  console.log(`   ${created} dossiers historiques créés`);
}

/**
 * Pièces de démonstration pour la recherche documentaire (L8) : procès-verbaux, notes de calcul et
 * rapports au format texte, rattachés aux dossiers historiques. Ignoré si déjà présent.
 */
export async function seedHistoryDocuments(prisma: PrismaClient, ctx: HistoryContext & { storageRoot: string }): Promise<void> {
  const marker = 'Pièce de démonstration (recherche documentaire)';
  if ((await prisma.document.count({ where: { description: marker } })) > 0) {
    console.log('→ Pièces de démonstration déjà présentes, aucun ajout.');
    return;
  }
  const dossiers = await prisma.dossier.findMany({
    where: { createdAt: { lt: new Date(Date.now() - 60 * D) }, documents: { none: {} } },
    select: { id: true, reference: true, title: true, landReference: true, locality: true, district: true, areaSqm: true, ownerId: true, createdAt: true, closedAt: true, serviceType: { select: { code: true } }, client: { select: { name: true, firstName: true } } },
    orderBy: { createdAt: 'asc' },
    take: 60,
  });
  if (!dossiers.length) return;
  console.log('→ Pièces de démonstration (recherche documentaire)');
  const classes = new Map((await prisma.documentClass.findMany({ select: { id: true, code: true } })).map((c) => [c.code, c.id]));
  const r = prng(918);
  let n = 0;
  for (const d of dossiers) {
    const tf = d.landReference ?? `TF ${r.int(1000, 99999)} de ${d.district ?? 'Abidjan'}`;
    const area = Math.round(Number(d.areaSqm ?? r.int(500, 5000)));
    const client = `${d.client.name}${d.client.firstName ? ` ${d.client.firstName}` : ''}`;
    const date = (d.closedAt ?? d.createdAt).toISOString().slice(0, 10);
    const bornes = Array.from({ length: 4 }, (_, i) => `B${i + 1} : X = ${r.int(380000, 420000)}.${r.int(10, 99)} m ; Y = ${r.int(580000, 620000)}.${r.int(10, 99)} m`).join('\n');
    const docs: { cls: string; title: string; file: string; body: string }[] = [
      {
        cls: 'PV_BORNAGE',
        title: `Procès-verbal de bornage — ${d.locality ?? d.reference}`,
        file: 'pv-bornage.txt',
        body: `PROCÈS-VERBAL DE BORNAGE CONTRADICTOIRE\nDossier ${d.reference} — ${d.title}\nRequérant : ${client}\nTitre foncier : ${tf}\nLocalité : ${d.locality ?? ''}, sous-préfecture de ${d.district ?? ''}\n\nLe ${date}, en présence des riverains dûment convoqués, le géomètre-expert a procédé à l’implantation des bornes et à la reconnaissance des limites de la parcelle.\nContenance mesurée : ${area} m².\nCoordonnées des bornes (système WGS 84 / UTM 30N) :\n${bornes}\n\nAucune contestation n’a été formulée par les voisins présents. Le présent procès-verbal est signé par les parties.`,
      },
      {
        cls: 'CALCULS',
        title: `Note de calcul des coordonnées — ${d.reference}`,
        file: 'note-calcul.txt',
        body: `NOTE DE CALCUL\nLevé GNSS en mode RTK, rattachement au réseau géodésique national.\nFermeture planimétrique : ${r.int(1, 9)} cm (tolérance 10 cm).\nSuperficie calculée : ${area} m² ; périmètre : ${r.int(80, 400)} m.\nRéférence foncière : ${tf}.\n${bornes}`,
      },
    ];
    if (d.serviceType.code === 'ACD' || d.serviceType.code === 'CERTIFICAT_FONCIER') {
      docs.push({
        cls: 'PLAN_SITUATION',
        title: `Extrait topographique — ${d.locality ?? d.reference}`,
        file: 'extrait-topographique.txt',
        body: `EXTRAIT TOPOGRAPHIQUE\nDossier technique ${d.serviceType.code === 'ACD' ? 'd’arrêté de concession définitive (ACD), lettre d’attribution jointe' : 'de délimitation pour certificat foncier, attestation villageoise jointe'}.\nParcelle située à ${d.locality ?? ''} (${d.district ?? ''}), contenance ${area} m².`,
      });
    }
    for (const doc of docs) {
      const classId = classes.get(doc.cls);
      if (!classId) continue;
      const created = await prisma.document.create({ data: { dossierId: d.id, classId, title: doc.title, description: marker, createdById: d.ownerId, versionCount: 1, createdAt: d.closedAt ?? d.createdAt } });
      const buf = Buffer.from(doc.body, 'utf8');
      const storageKey = `${d.id}/${created.id}/v1-${randomUUID()}.txt`;
      const full = path.resolve(ctx.storageRoot, storageKey);
      await mkdir(path.dirname(full), { recursive: true });
      await writeFile(full, buf, { flag: 'wx' });
      await prisma.documentVersion.create({ data: { documentId: created.id, version: 1, fileName: doc.file, mimeType: 'text/plain', size: buf.length, sha256: createHash('sha256').update(buf).digest('hex'), storageKey, uploadedById: d.ownerId, uploadedAt: d.closedAt ?? d.createdAt } });
      await prisma.event.create({ data: { eventType: 'DOCUMENT.CREATED', entityType: 'DOCUMENT', entityId: created.id, dossierId: d.id, actorId: d.ownerId, newState: { title: doc.title, class: doc.cls, version: 1, fileName: doc.file, seed: 'history' } } });
      n++;
    }
  }
  console.log(`   ${n} pièces créées`);
}
