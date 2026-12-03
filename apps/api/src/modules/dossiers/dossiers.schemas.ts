import { DossierState, DossierStatus, OriginCode, Priority } from '@prisma/client';
import { z } from 'zod';
import { isoDate, money, optionalText, pagination, requiredText, uuid } from '../../common/validation/zod';

/**
 * Origine du dossier (CDC §7.1, RM-001) : les données à tracer dépendent du code d'origine.
 * Le schéma discriminé rend chaque champ obligatoire ou non selon l'origine.
 */
const common = { notes: optionalText, occurredAt: isoDate.optional() };

export const originSchema = z.discriminatedUnion('code', [
  z.object({ code: z.literal(OriginCode.SIEGE), originOrgUnitId: uuid, initiatorUserId: uuid.optional(), channel: requiredText.max(80), ...common }),
  z.object({ code: z.literal(OriginCode.SUCCURSALE), originBranchId: uuid, initiatorUserId: uuid.optional(), channel: optionalText, ...common }),
  z.object({ code: z.literal(OriginCode.CLIENT), channel: requiredText.max(80), campaign: optionalText, ...common }),
  z.object({ code: z.literal(OriginCode.RECOMMANDATION), recommendedByName: requiredText.max(160), relationship: optionalText, ...common }),
  z.object({ code: z.literal(OriginCode.PARTENAIRE), partnerId: uuid, partnerReference: optionalText, ...common }),
  z.object({ code: z.literal(OriginCode.APPORTEUR), referrerId: uuid, referrerReference: optionalText, ...common }),
  z.object({ code: z.literal(OriginCode.INTERNE), originOrgUnitId: uuid, initiatorUserId: uuid.optional(), ...common }),
]);
export type OriginInput = z.infer<typeof originSchema>;

const landFields = {
  landReference: optionalText,
  region: optionalText,
  department: optionalText,
  district: optionalText,
  locality: optionalText,
  latitude: z.coerce.number().min(-90).max(90).nullable().optional(),
  longitude: z.coerce.number().min(-180).max(180).nullable().optional(),
  areaSqm: z.coerce.number().min(0).nullable().optional(),
};

export const createDossierSchema = z.object({
  title: requiredText.max(200),
  description: optionalText,
  clientId: uuid,
  serviceTypeId: uuid,
  branchId: uuid,
  orgUnitId: uuid,
  ownerId: uuid.optional(),
  priority: z.nativeEnum(Priority).default('NORMALE'),
  urgent: z.boolean().default(false),
  origin: originSchema,
  ...landFields,
  estimatedCost: money.nullable().optional(),
  estimatedDelayDays: z.number().int().positive().nullable().optional(),
  quotedPrice: money.nullable().optional(),
  dueAt: isoDate.nullable().optional(),
  /** Passe outre l'avertissement de doublon (la décision est tracée dans l'événement de création). */
  ignoreDuplicates: z.boolean().default(false),
});
export type CreateDossierInput = z.infer<typeof createDossierSchema>;

export const updateDossierSchema = z
  .object({
    title: requiredText.max(200),
    description: optionalText,
    priority: z.nativeEnum(Priority),
    urgent: z.boolean(),
    ownerId: uuid,
    ...landFields,
    estimatedCost: money.nullable(),
    estimatedDelayDays: z.number().int().positive().nullable(),
    quotedPrice: money.nullable(),
    dueAt: isoDate.nullable(),
  })
  .partial()
  .extend({ version: z.number().int().min(1), reason: optionalText });
export type UpdateDossierInput = z.infer<typeof updateDossierSchema>;

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

export const listDossiersSchema = pagination.extend({
  q: z.string().trim().max(100).optional(),
  status: z.nativeEnum(DossierStatus).optional(),
  /** États du CDC v2.2, séparés par des virgules (ex. « SUSPENDU,LITIGE »). */
  state: z
    .string()
    .trim()
    .max(400)
    .transform((v) => v.split(',').map((s) => s.trim()).filter(Boolean))
    .pipe(z.array(z.nativeEnum(DossierState)))
    .optional(),
  branchId: uuid.optional(),
  orgUnitId: uuid.optional(),
  clientId: uuid.optional(),
  serviceTypeId: uuid.optional(),
  ownerId: uuid.optional(),
  originCode: z.nativeEnum(OriginCode).optional(),
  priority: z.nativeEnum(Priority).optional(),
  urgent: bool.optional(),
  overdue: bool.optional(),
  /** Dossiers actifs sur une période (drill-down du reporting) : créés avant la fin, non clos avant le début. */
  periodFrom: isoDate.optional(),
  periodTo: isoDate.optional(),
  sort: z.enum(['createdAt', 'dueAt', 'lastActivityAt', 'reference', 'priority']).default('createdAt'),
  dir: z.enum(['asc', 'desc']).default('desc'),
});
export type ListDossiersQuery = z.infer<typeof listDossiersSchema>;

export const duplicatesSchema = z.object({ clientId: uuid.optional(), serviceTypeId: uuid.optional(), landReference: z.string().trim().max(80).optional() });

export const qualifySchema = z.object({
  firstStepResponsibleId: uuid.optional(),
  executantId: uuid.optional(),
  comment: optionalText,
});

export const checklistItemSchema = z.object({ checked: z.boolean(), comment: optionalText });
export const addChecklistItemSchema = z.object({ label: requiredText.max(200), mandatory: z.boolean().default(true) });
export const reasonSchema = z.object({ reason: requiredText.max(2000) });

export const stateActionSchema = z.object({
  action: z.enum(['RECEIVE', 'MARK_INCOMPLETE', 'HOLD', 'SUSPEND', 'RESUME', 'WAIT_THIRD_PARTY', 'DISPUTE', 'REJECT', 'ACCOMPANY', 'WARRANTY', 'CLOSE', 'ARCHIVE']),
  reason: optionalText,
  reasonCode: z.string().trim().max(80).nullable().optional(),
});
export type StateActionInput = z.infer<typeof stateActionSchema>;
