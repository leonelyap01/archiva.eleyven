import { EscalationTrigger, Priority } from '@prisma/client';

/**
 * Matrice d'escalade (CDC §17) : pour chaque déclencheur, la liste des destinataires par niveau.
 * Le niveau 1 est notifié dès la détection ; on passe au niveau suivant après
 * `escalation.level_delay_hours` sans résolution ; au dernier niveau, relance périodique.
 */
export type TargetRole =
  | 'ASSIGNEE' // affectataire
  | 'STEP_RESPONSIBLE' // responsable d'étape
  | 'DOSSIER_OWNER' // propriétaire du dossier
  | 'N1' // N+1 de l'affectataire
  | 'N2'
  | 'N3'
  | 'CONTROLLERS' // contrôleurs désignés sur l'étape (ou responsable d'étape à défaut)
  | 'CONTROLLERS_N1'
  | 'VALIDATORS'
  | 'VALIDATORS_N1';

export interface EscalationRule {
  levels: TargetRole[][];
  priority: Priority;
}

export const ESCALATION_RULES: Record<EscalationTrigger, EscalationRule> = {
  NOT_RECEIVED: { levels: [['ASSIGNEE'], ['N1'], ['N2']], priority: 'NORMALE' },
  SLA_NEAR: { levels: [['ASSIGNEE'], ['N1'], ['N2']], priority: 'HAUTE' },
  SLA_OVERDUE: { levels: [['ASSIGNEE', 'N1'], ['N2'], ['N3']], priority: 'CRITIQUE' },
  INACTIVE: { levels: [['ASSIGNEE', 'N1'], ['N2']], priority: 'HAUTE' },
  BLOCKED: { levels: [['STEP_RESPONSIBLE', 'N1'], ['N2']], priority: 'CRITIQUE' },
  WAITING_LONG: { levels: [['ASSIGNEE', 'STEP_RESPONSIBLE'], ['N1']], priority: 'NORMALE' },
  CONTROL_LATE: { levels: [['CONTROLLERS', 'STEP_RESPONSIBLE'], ['CONTROLLERS_N1']], priority: 'HAUTE' },
  CORRECTION_LATE: { levels: [['ASSIGNEE', 'STEP_RESPONSIBLE'], ['N1']], priority: 'HAUTE' },
  VALIDATION_LATE: { levels: [['VALIDATORS', 'STEP_RESPONSIBLE'], ['VALIDATORS_N1']], priority: 'HAUTE' },
  REPEATED_CORRECTIONS: { levels: [['N1', 'STEP_RESPONSIBLE']], priority: 'HAUTE' },
};

/** Contexte d'une affectation, pré-résolu par le service pour éviter des lectures par niveau. */
export interface EscalationContext {
  assigneeId: string;
  stepResponsibleId: string | null;
  dossierOwnerId: string;
  /** Chaîne hiérarchique de l'affectataire : [N+1, N+2, N+3…]. */
  managerChain: string[];
  controllerIds: string[];
  controllerManagerIds: string[];
  validatorIds: string[];
  validatorManagerIds: string[];
}

/**
 * Résout les destinataires d'un niveau. Si un rôle n'existe pas (sommet de hiérarchie),
 * on remonte au dernier supérieur disponible ; un niveau vide hérite du niveau précédent.
 */
export function resolveTargets(trigger: EscalationTrigger, level: number, ctx: EscalationContext): string[] {
  const rule = ESCALATION_RULES[trigger];
  const roles = rule.levels[Math.min(level, rule.levels.length) - 1];
  const chainAt = (n: number) => ctx.managerChain[n - 1] ?? ctx.managerChain[ctx.managerChain.length - 1];
  const out = new Set<string>();
  for (const role of roles) {
    switch (role) {
      case 'ASSIGNEE': out.add(ctx.assigneeId); break;
      case 'STEP_RESPONSIBLE': if (ctx.stepResponsibleId) out.add(ctx.stepResponsibleId); break;
      case 'DOSSIER_OWNER': out.add(ctx.dossierOwnerId); break;
      case 'N1': { const id = chainAt(1); if (id) out.add(id); break; }
      case 'N2': { const id = chainAt(2); if (id) out.add(id); break; }
      case 'N3': { const id = chainAt(3); if (id) out.add(id); break; }
      case 'CONTROLLERS': for (const id of ctx.controllerIds.length ? ctx.controllerIds : ctx.stepResponsibleId ? [ctx.stepResponsibleId] : []) out.add(id); break;
      case 'CONTROLLERS_N1': for (const id of ctx.controllerManagerIds) out.add(id); break;
      case 'VALIDATORS': for (const id of ctx.validatorIds.length ? ctx.validatorIds : ctx.stepResponsibleId ? [ctx.stepResponsibleId] : []) out.add(id); break;
      case 'VALIDATORS_N1': for (const id of ctx.validatorManagerIds) out.add(id); break;
    }
  }
  if (out.size === 0 && level > 1) return resolveTargets(trigger, level - 1, ctx);
  return [...out];
}

export function maxLevel(trigger: EscalationTrigger): number {
  return ESCALATION_RULES[trigger].levels.length;
}
