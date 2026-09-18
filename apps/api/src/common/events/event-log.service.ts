import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestContextStore } from '../context/request-context';
import { PrismaService, Tx } from '../prisma/prisma.service';

/** Catalogue des types d'événements métier (CDC §21). Préfixé par domaine. */
export const EventTypes = {
  CABINET_PROVISIONED: 'CABINET.PROVISIONED',
  AUTH_LOGIN_SUCCESS: 'AUTH.LOGIN_SUCCESS',
  AUTH_LOGIN_FAILED: 'AUTH.LOGIN_FAILED',
  AUTH_LOCKED: 'AUTH.ACCOUNT_LOCKED',
  AUTH_LOGOUT: 'AUTH.LOGOUT',
  AUTH_REFRESH: 'AUTH.TOKEN_REFRESHED',
  AUTH_PASSWORD_CHANGED: 'AUTH.PASSWORD_CHANGED',
  ADMIN_CREATED: 'ADMIN.CREATED',
  ADMIN_UPDATED: 'ADMIN.UPDATED',
  ADMIN_DEACTIVATED: 'ADMIN.DEACTIVATED',
  ADMIN_ROLES_CHANGED: 'ADMIN.ROLES_CHANGED',
  ADMIN_PASSWORD_RESET: 'ADMIN.PASSWORD_RESET',
  DOSSIER_CREATED: 'DOSSIER.CREATED',
  DOSSIER_UPDATED: 'DOSSIER.UPDATED',
  DOSSIER_CHECKLIST_UPDATED: 'DOSSIER.CHECKLIST_UPDATED',
  DOSSIER_QUALIFIED: 'DOSSIER.QUALIFIED',
  DOSSIER_OWNER_CHANGED: 'DOSSIER.OWNER_CHANGED',
  DOSSIER_CLOSED: 'DOSSIER.CLOSED',
  DOSSIER_CANCELLED: 'DOSSIER.CANCELLED',
  DOSSIER_REOPENED: 'DOSSIER.REOPENED',
  STEP_ACTIVATED: 'STEP.ACTIVATED',
  STEP_COMPLETED: 'STEP.COMPLETED',
  STEP_RESPONSIBLE_CHANGED: 'STEP.RESPONSIBLE_CHANGED',
  ASSIGNMENT_CREATED: 'ASSIGNMENT.CREATED',
  ASSIGNMENT_REASSIGNED: 'ASSIGNMENT.REASSIGNED',
  ASSIGNMENT_STATUS_CHANGED: 'ASSIGNMENT.STATUS_CHANGED',
  DECISION_CONTROL: 'DECISION.CONTROL',
  DECISION_VALIDATION: 'DECISION.VALIDATION',
  ATTENTION_REQUESTED: 'SUPERVISION.ATTENTION_REQUESTED',
  ESCALATION_CREATED: 'ESCALATION.CREATED',
  ESCALATION_RAISED: 'ESCALATION.RAISED',
  ESCALATION_REMINDED: 'ESCALATION.REMINDED',
  ESCALATION_ACKNOWLEDGED: 'ESCALATION.ACKNOWLEDGED',
  ESCALATION_RESOLVED: 'ESCALATION.RESOLVED',
  DOCUMENT_CREATED: 'DOCUMENT.CREATED',
  DOCUMENT_VERSION_ADDED: 'DOCUMENT.VERSION_ADDED',
  DOCUMENT_UPDATED: 'DOCUMENT.UPDATED',
  DOCUMENT_DELETED: 'DOCUMENT.DELETED',
  DOCUMENT_DOWNLOADED: 'DOCUMENT.DOWNLOADED',
  DOCUMENT_VALIDATED: 'DOCUMENT.VALIDATED',
  CONTROL_STARTED: 'CONTROL.STARTED',
  CONTROL_COMPLETED: 'CONTROL.COMPLETED',
  CONTROL_CANCELLED: 'CONTROL.CANCELLED',
  OBSERVATION_CREATED: 'OBSERVATION.CREATED',
  OBSERVATION_CORRECTED: 'OBSERVATION.CORRECTED',
  OBSERVATION_VERIFIED: 'OBSERVATION.VERIFIED',
  OBSERVATION_REOPENED: 'OBSERVATION.REOPENED',
  OBSERVATION_CLOSED: 'OBSERVATION.CLOSED',
  BUDGET_UPDATED: 'BUDGET.UPDATED',
  BUDGET_ALERT: 'BUDGET.ALERT',
  COST_CREATED: 'COST.CREATED',
  COST_CANCELLED: 'COST.CANCELLED',
  TIME_CREATED: 'TIME.CREATED',
  TIME_CANCELLED: 'TIME.CANCELLED',
  INVOICE_CREATED: 'INVOICE.CREATED',
  INVOICE_UPDATED: 'INVOICE.UPDATED',
  INVOICE_ISSUED: 'INVOICE.ISSUED',
  INVOICE_CANCELLED: 'INVOICE.CANCELLED',
  PAYMENT_RECORDED: 'PAYMENT.RECORDED',
  PAYMENT_CANCELLED: 'PAYMENT.CANCELLED',
  LAND_OBJECT_CREATED: 'LAND_OBJECT.CREATED',
  LAND_OBJECT_UPDATED: 'LAND_OBJECT.UPDATED',
  LAND_OBJECT_ARCHIVED: 'LAND_OBJECT.ARCHIVED',
  LAND_OBJECT_LINKED: 'LAND_OBJECT.LINKED',
  LAND_OBJECT_UNLINKED: 'LAND_OBJECT.UNLINKED',
  LAND_OBJECT_IMPORTED: 'LAND_OBJECT.IMPORTED',
  LAND_GEOMETRY_VERSION_ADDED: 'LAND_GEOMETRY.VERSION_ADDED',
  AI_SIGNAL_RAISED: 'AI.SIGNAL_RAISED',
  AI_SIGNAL_DISMISSED: 'AI.SIGNAL_DISMISSED',
  AI_DAILY_BRIEF_SENT: 'AI.DAILY_BRIEF_SENT',
  AI_LLM_REQUEST: 'AI.LLM_REQUEST',
  INTEGRATION_API_CLIENT_CREATED: 'INTEGRATION.API_CLIENT_CREATED',
  INTEGRATION_API_CLIENT_REVOKED: 'INTEGRATION.API_CLIENT_REVOKED',
  INTEGRATION_WEBHOOK_CREATED: 'INTEGRATION.WEBHOOK_CREATED',
  INTEGRATION_WEBHOOK_UPDATED: 'INTEGRATION.WEBHOOK_UPDATED',
  INTEGRATION_WEBHOOK_DELETED: 'INTEGRATION.WEBHOOK_DELETED',
  INTEGRATION_ACCOUNTING_EXPORTED: 'INTEGRATION.ACCOUNTING_EXPORTED',
} as const;

export type EventType = (typeof EventTypes)[keyof typeof EventTypes];

export interface AppendEventInput {
  eventType: EventType;
  entityType: string;
  entityId: string;
  dossierId?: string | null;
  oldState?: unknown;
  newState?: unknown;
  reason?: string | null;
  /** Force l'acteur (ex. tentative de connexion : l'utilisateur n'est pas encore authentifié). */
  actorId?: string | null;
}

/**
 * Journal d'événements append-only. L'horodatage serveur, le chaînage d'empreintes et
 * l'interdiction de modification sont garantis par triggers PostgreSQL (voir migration initiale).
 */
@Injectable()
export class EventLogService {
  constructor(private readonly prisma: PrismaService) {}

  async append(tx: Tx | PrismaService, input: AppendEventInput): Promise<void> {
    const ctx = RequestContextStore.get();
    await tx.event.create({
      data: {
        eventType: input.eventType,
        entityType: input.entityType,
        entityId: input.entityId,
        dossierId: input.dossierId ?? null,
        actorId: input.actorId === undefined ? (ctx?.actorId ?? null) : input.actorId,
        oldState: toJson(input.oldState),
        newState: toJson(input.newState),
        reason: input.reason ?? null,
        requestId: ctx?.requestId ?? null,
        correlationId: ctx?.correlationId ?? null,
        sessionId: ctx?.sessionId ?? null,
        ip: ctx?.ip ?? null,
        userAgent: ctx?.userAgent ?? null,
      },
    });
  }

  /** Enregistre hors transaction (ex. échec d'authentification). */
  appendNow(input: AppendEventInput): Promise<void> {
    return this.append(this.prisma, input);
  }
}

function toJson(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull | undefined {
  if (value === undefined) return undefined;
  if (value === null) return Prisma.JsonNull;
  // Sérialise Date / Decimal / BigInt proprement et ne conserve que les champs utiles à la preuve.
  return JSON.parse(
    JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)),
  ) as Prisma.InputJsonValue;
}

/** Extrait, pour l'audit avant/après, uniquement les champs qui ont changé. */
export function diffStates<T extends Record<string, unknown>>(
  before: T,
  after: Partial<T>,
): { old: Partial<T>; new: Partial<T> } {
  const oldState: Partial<T> = {};
  const newState: Partial<T> = {};
  for (const key of Object.keys(after) as (keyof T)[]) {
    const a = before[key];
    const b = after[key];
    if (b === undefined) continue;
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      oldState[key] = a;
      newState[key] = b as T[keyof T];
    }
  }
  return { old: oldState, new: newState };
}
