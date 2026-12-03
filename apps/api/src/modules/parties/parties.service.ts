import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ClientType, PartyProofKind, PartyRole, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { userPublicSelect } from '../../common/selects';
import { paged, Pagination, skipTake } from '../../common/validation/zod';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { ScopeService } from '../scope/scope.service';
import { SigService } from '../sig/sig.service';
import { compactId, compactName, compactPhone, missingProofs, partyCode, PROOF_LABELS } from './party-rules';

export interface PartyInput {
  type: ClientType;
  name: string;
  firstName?: string | null;
  birthDate?: Date | null;
  birthPlace?: string | null;
  idType?: string | null;
  idNumber?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  clientId?: string | null;
  notes?: string | null;
}

export interface DossierPartyInput {
  partyId?: string | null;
  party?: PartyInput | null;
  ignoreDuplicates?: boolean;
  role: PartyRole;
  landObjectId?: string | null;
  share?: string | null;
  representsId?: string | null;
  notes?: string | null;
}

export interface ProofInput {
  kind: PartyProofKind;
  reference?: string | null;
  issuedAt?: Date | null;
  validUntil?: Date | null;
  documentVersionId?: string | null;
  dossierPartyId?: string | null;
  comment?: string | null;
}

const partySummary = { id: true, code: true, type: true, name: true, firstName: true, phone: true, idType: true, idNumber: true, deactivatedAt: true } satisfies Prisma.PartySelect;

const proofInclude = {
  verifiedBy: { select: userPublicSelect },
  createdBy: { select: userPublicSelect },
  documentVersion: { select: { id: true, version: true, fileName: true, document: { select: { id: true, title: true, dossierId: true } } } },
} satisfies Prisma.PartyProofInclude;

const roleInclude = {
  party: { select: { ...partySummary, proofs: { include: proofInclude, orderBy: { createdAt: 'desc' } } } },
  landObject: { select: { id: true, reference: true, archivaId: true } },
  represents: { select: partySummary },
  addedBy: { select: userPublicSelect },
  removedBy: { select: userPublicSelect },
} satisfies Prisma.DossierPartyInclude;

type RoleRow = Prisma.DossierPartyGetPayload<{ include: typeof roleInclude }>;

const displayName = (p: { name: string; firstName: string | null }) => (p.firstName ? `${p.name} ${p.firstName}` : p.name);

/**
 * Parties (CDC ARCHIVA v2.2 EF-FO-04) : référentiel des personnes intervenant sur les dossiers (propriétaires, ayants
 * droit, mandataires, riverains…), leurs rôles par dossier et par parcelle, et les justificatifs de qualité.
 */
@Injectable()
export class PartiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly sig: SigService,
  ) {}

  // --- Référentiel -------------------------------------------------------------------------------

  async list(q: Pagination & { q?: string; includeInactive?: boolean }) {
    const where: Prisma.PartyWhereInput = {
      ...(q.includeInactive ? {} : { deactivatedAt: null }),
      ...(q.q
        ? { OR: [{ name: { contains: q.q, mode: 'insensitive' } }, { firstName: { contains: q.q, mode: 'insensitive' } }, { code: { contains: q.q, mode: 'insensitive' } }, { idNumber: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.party.findMany({ where, orderBy: [{ name: 'asc' }, { firstName: 'asc' }], ...skipTake(q), select: { ...partySummary, email: true, _count: { select: { roles: { where: { removedAt: null } } } } } }),
      this.prisma.party.count({ where }),
    ]);
    return paged(items.map(({ _count, ...p }) => ({ ...p, activeRoles: _count.roles })), total, q);
  }

  async get(user: AuthUser, id: string) {
    const party = await this.prisma.party.findUnique({
      where: { id },
      include: { client: { select: { id: true, name: true } }, createdBy: { select: userPublicSelect }, proofs: { include: proofInclude, orderBy: { createdAt: 'desc' } } },
    });
    if (!party) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Partie introuvable' });
    const scope = await this.scope.forUser(user);
    const roles = await this.prisma.dossierParty.findMany({
      where: { OR: [{ partyId: id }, { representsId: id }], dossier: this.scope.dossierWhere(scope, user) },
      include: { dossier: { select: { id: true, reference: true, title: true, state: true } }, landObject: { select: { id: true, reference: true, archivaId: true } }, party: { select: partySummary }, represents: { select: partySummary } },
      orderBy: { addedAt: 'desc' },
    });
    const hiddenRoles = (await this.prisma.dossierParty.count({ where: { OR: [{ partyId: id }, { representsId: id }] } })) - roles.length;
    return { ...party, roles, hiddenRoles };
  }

  async create(user: AuthUser, input: PartyInput, ignoreDuplicates = false) {
    return this.prisma.$transaction((tx) => this.createInTx(tx, user, input, ignoreDuplicates));
  }

  async update(user: AuthUser, id: string, input: Partial<PartyInput>) {
    const before = await this.prisma.party.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Partie introuvable' });
    if (input.clientId) await this.assertClient(input.clientId);
    return this.prisma.$transaction(async (tx) => {
      const data = this.partyData(input);
      const after = await tx.party.update({ where: { id }, data });
      const diff = diffStates(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
      if (Object.keys(diff.new).length) await this.events.append(tx, { eventType: EventTypes.PARTY_UPDATED, entityType: 'PARTY', entityId: id, oldState: diff.old, newState: diff.new });
      return after;
    });
  }

  async deactivate(user: AuthUser, id: string, reason: string) {
    const party = await this.prisma.party.findUnique({ where: { id } });
    if (!party) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Partie introuvable' });
    if (party.deactivatedAt) throw new ConflictException({ error: 'ALREADY_INACTIVE', message: 'Partie déjà désactivée' });
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.party.update({ where: { id }, data: { deactivatedAt: new Date() } });
      await this.events.append(tx, { eventType: EventTypes.PARTY_DEACTIVATED, entityType: 'PARTY', entityId: id, reason, newState: { code: party.code } });
      return after;
    });
  }

  // --- Rôles dans un dossier ---------------------------------------------------------------------

  async listForDossier(user: AuthUser, dossierId: string, includeRemoved = false) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.dossierParty.findMany({
      where: { dossierId, ...(includeRemoved ? {} : { removedAt: null }) },
      include: roleInclude,
      orderBy: [{ removedAt: { sort: 'asc', nulls: 'first' } }, { addedAt: 'asc' }],
    });
    return rows.map((r) => this.serializeRole(r));
  }

  async listForLandObject(user: AuthUser, landObjectId: string) {
    await this.sig.assertObjectAccess(user, landObjectId);
    const scope = await this.scope.forUser(user);
    const rows = await this.prisma.dossierParty.findMany({
      where: { landObjectId, removedAt: null, dossier: this.scope.dossierWhere(scope, user) },
      include: { ...roleInclude, dossier: { select: { id: true, reference: true, title: true, state: true } } },
      orderBy: { addedAt: 'asc' },
    });
    return rows.map((r) => ({ ...this.serializeRole(r), dossier: r.dossier }));
  }

  async addToDossier(user: AuthUser, dossierId: string, input: DossierPartyInput) {
    await this.scope.assertDossierAccess(user, dossierId);
    if (!input.partyId === !input.party) throw new BadRequestException({ error: 'PARTY_REQUIRED', message: 'Indiquer une partie existante ou en saisir une nouvelle' });
    if (input.role === 'MANDATAIRE' && !input.representsId) throw new BadRequestException({ error: 'REPRESENTS_REQUIRED', message: 'Un mandataire doit indiquer la partie qu’il représente' });
    if (input.role !== 'MANDATAIRE' && input.representsId) throw new BadRequestException({ error: 'REPRESENTS_NOT_ALLOWED', message: 'Seul un mandataire représente une autre partie' });
    if (input.landObjectId) {
      const link = await this.prisma.dossierLandObject.findFirst({ where: { dossierId, landObjectId: input.landObjectId } });
      if (!link) throw new BadRequestException({ error: 'LAND_OBJECT_NOT_LINKED', message: 'La parcelle n’est pas rattachée à ce dossier' });
    }
    if (input.representsId) {
      const represented = await this.prisma.dossierParty.findFirst({ where: { dossierId, partyId: input.representsId, removedAt: null, role: { not: 'MANDATAIRE' } } });
      if (!represented) throw new BadRequestException({ error: 'REPRESENTED_NOT_IN_DOSSIER', message: 'La partie représentée doit d’abord être enregistrée dans le dossier' });
    }
    const id = await this.prisma.$transaction(async (tx) => {
      let partyId = input.partyId ?? null;
      if (partyId) {
        const party = await tx.party.findUnique({ where: { id: partyId } });
        if (!party) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Partie introuvable' });
        if (party.deactivatedAt) throw new BadRequestException({ error: 'PARTY_INACTIVE', message: 'Cette partie est désactivée' });
      } else {
        partyId = (await this.createInTx(tx, user, input.party!, input.ignoreDuplicates ?? false)).id;
      }
      if (partyId === input.representsId) throw new BadRequestException({ error: 'SELF_REPRESENTATION', message: 'Une partie ne peut pas se représenter elle-même' });
      const dup = await tx.dossierParty.findFirst({ where: { dossierId, partyId, role: input.role, landObjectId: input.landObjectId ?? null, removedAt: null } });
      if (dup) throw new ConflictException({ error: 'ROLE_EXISTS', message: 'Cette partie a déjà ce rôle dans le dossier' });
      const row = await tx.dossierParty.create({
        data: { dossierId, partyId, role: input.role, landObjectId: input.landObjectId ?? null, share: input.share ?? null, representsId: input.representsId ?? null, notes: input.notes ?? null, addedById: user.id },
        include: { party: { select: { code: true, name: true, firstName: true } } },
      });
      await this.events.append(tx, { eventType: EventTypes.PARTY_ADDED, entityType: 'DOSSIER_PARTY', entityId: row.id, dossierId, newState: { partyId, party: row.party.code, name: displayName(row.party), role: row.role, landObjectId: row.landObjectId, share: row.share, representsId: row.representsId } });
      return row.id;
    });
    const created = await this.prisma.dossierParty.findUniqueOrThrow({ where: { id }, include: roleInclude });
    return this.serializeRole(created);
  }

  async removeFromDossier(user: AuthUser, id: string, reason: string) {
    const row = await this.prisma.dossierParty.findUnique({ where: { id }, include: { party: { select: { code: true, name: true, firstName: true } } } });
    if (!row) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Rôle introuvable' });
    await this.scope.assertDossierAccess(user, row.dossierId);
    if (row.removedAt) throw new ConflictException({ error: 'ALREADY_REMOVED', message: 'Cette partie a déjà été retirée du dossier' });
    const mandates = row.role !== 'MANDATAIRE' ? await this.prisma.dossierParty.count({ where: { dossierId: row.dossierId, representsId: row.partyId, removedAt: null } }) : 0;
    const stillPresent = await this.prisma.dossierParty.count({ where: { dossierId: row.dossierId, partyId: row.partyId, removedAt: null, role: { not: 'MANDATAIRE' }, id: { not: id } } });
    if (mandates && !stillPresent) throw new ConflictException({ error: 'HAS_MANDATARY', message: 'Retirer d’abord le mandataire qui représente cette partie' });
    await this.prisma.$transaction(async (tx) => {
      await tx.dossierParty.update({ where: { id }, data: { removedAt: new Date(), removedById: user.id, removeReason: reason } });
      await this.events.append(tx, { eventType: EventTypes.PARTY_REMOVED, entityType: 'DOSSIER_PARTY', entityId: id, dossierId: row.dossierId, reason, oldState: { partyId: row.partyId, party: row.party.code, name: displayName(row.party), role: row.role, landObjectId: row.landObjectId } });
    });
    return this.serializeRole(await this.prisma.dossierParty.findUniqueOrThrow({ where: { id }, include: roleInclude }));
  }

  // --- Justificatifs -----------------------------------------------------------------------------

  async addProof(user: AuthUser, partyId: string, input: ProofInput) {
    const party = await this.prisma.party.findUnique({ where: { id: partyId } });
    if (!party) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Partie introuvable' });
    let dossierId: string | null = null;
    if (input.dossierPartyId) {
      const role = await this.prisma.dossierParty.findUnique({ where: { id: input.dossierPartyId } });
      if (!role || role.partyId !== partyId) throw new BadRequestException({ error: 'ROLE_MISMATCH', message: 'Le rôle indiqué n’appartient pas à cette partie' });
      await this.scope.assertDossierAccess(user, role.dossierId);
      dossierId = role.dossierId;
    }
    if (input.documentVersionId) {
      const version = await this.prisma.documentVersion.findUnique({ where: { id: input.documentVersionId }, select: { document: { select: { dossierId: true, deletedAt: true } } } });
      if (!version || version.document.deletedAt) throw new BadRequestException({ error: 'DOCUMENT_NOT_FOUND', message: 'Pièce numérisée introuvable' });
      await this.scope.assertDossierAccess(user, version.document.dossierId);
    }
    if (input.issuedAt && input.validUntil && input.validUntil < input.issuedAt) throw new BadRequestException({ error: 'INVALID_DATES', message: 'La date de validité précède la date de délivrance' });
    return this.prisma.$transaction(async (tx) => {
      const proof = await tx.partyProof.create({
        data: { partyId, kind: input.kind, reference: input.reference ?? null, issuedAt: input.issuedAt ?? null, validUntil: input.validUntil ?? null, documentVersionId: input.documentVersionId ?? null, dossierPartyId: input.dossierPartyId ?? null, comment: input.comment ?? null, createdById: user.id },
        include: proofInclude,
      });
      await this.events.append(tx, { eventType: EventTypes.PARTY_PROOF_ADDED, entityType: 'PARTY', entityId: partyId, dossierId, newState: { proofId: proof.id, kind: proof.kind, label: PROOF_LABELS[proof.kind], reference: proof.reference, validUntil: proof.validUntil, documentVersionId: proof.documentVersionId } });
      return proof;
    });
  }

  async verifyProof(user: AuthUser, id: string, comment?: string | null) {
    const proof = await this.prisma.partyProof.findUnique({ where: { id }, include: { dossierParty: { select: { dossierId: true } } } });
    if (!proof) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Justificatif introuvable' });
    if (proof.dossierParty) await this.scope.assertDossierAccess(user, proof.dossierParty.dossierId);
    if (proof.verifiedAt) throw new ConflictException({ error: 'ALREADY_VERIFIED', message: 'Justificatif déjà vérifié' });
    if (proof.createdById === user.id && !hasPermission(user, 'dossier.state')) {
      // Le contrôle est fait par une autre personne que celle qui a saisi la pièce, sauf responsable habilité.
      throw new ConflictException({ error: 'FOUR_EYES', message: 'La vérification doit être faite par une autre personne que celle qui a enregistré la pièce' });
    }
    return this.prisma.$transaction(async (tx) => {
      const after = await tx.partyProof.update({ where: { id }, data: { verifiedAt: new Date(), verifiedById: user.id, comment: comment ?? proof.comment }, include: proofInclude });
      await this.events.append(tx, { eventType: EventTypes.PARTY_PROOF_VERIFIED, entityType: 'PARTY', entityId: proof.partyId, dossierId: proof.dossierParty?.dossierId ?? null, reason: comment ?? null, newState: { proofId: id, kind: proof.kind } });
      return after;
    });
  }

  /** Synthèse pour le contrôle de complétude d'un dossier : rôles dont un justificatif manque. */
  async completeness(dossierId: string) {
    const rows = await this.prisma.dossierParty.findMany({ where: { dossierId, removedAt: null }, include: roleInclude });
    return rows.map((r) => this.serializeRole(r)).filter((r) => r.missingProofs.length > 0);
  }

  // --- Internes ----------------------------------------------------------------------------------

  private serializeRole(r: RoleRow) {
    const { proofs, ...party } = r.party;
    const relevant = proofs.filter((p) => !p.dossierPartyId || p.dossierPartyId === r.id);
    return {
      ...r,
      party,
      proofs: relevant,
      missingProofs: r.removedAt ? [] : missingProofs(party.type, r.role, relevant, r.id),
    };
  }

  private partyData(input: Partial<PartyInput>) {
    const out: Prisma.PartyUncheckedUpdateInput = {};
    for (const k of ['type', 'name', 'firstName', 'birthDate', 'birthPlace', 'idType', 'idNumber', 'phone', 'email', 'address', 'clientId', 'notes'] as const) {
      if (input[k] !== undefined) (out as Record<string, unknown>)[k] = input[k];
    }
    return out;
  }

  private async assertClient(clientId: string) {
    const client = await this.prisma.client.findUnique({ where: { id: clientId }, select: { id: true } });
    if (!client) throw new BadRequestException({ error: 'CLIENT_NOT_FOUND', message: 'Client introuvable' });
  }

  /** Doublons probables : même numéro de pièce, ou même téléphone et même nom. */
  async findDuplicates(db: Tx | PrismaService, input: Pick<PartyInput, 'name' | 'firstName' | 'idNumber' | 'phone'>, excludeId?: string) {
    const id = compactId(input.idNumber);
    const phone = compactPhone(input.phone);
    if (!id && !phone) return [];
    const rows = await db.$queryRaw<{ id: string; code: string; name: string; firstName: string | null; phone: string | null; idNumber: string | null; byId: boolean }[]>`
      SELECT id, code, name, "firstName", phone, "idNumber",
             (${id}::text IS NOT NULL AND regexp_replace(upper(coalesce("idNumber", '')), '[^A-Z0-9]', '', 'g') = ${id}::text) AS "byId"
      FROM parties
      WHERE "deactivatedAt" IS NULL
        AND (${excludeId ?? null}::uuid IS NULL OR id <> ${excludeId ?? null}::uuid)
        AND ((${id}::text IS NOT NULL AND regexp_replace(upper(coalesce("idNumber", '')), '[^A-Z0-9]', '', 'g') = ${id}::text)
          OR (${phone}::text IS NOT NULL AND right(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 10) = ${phone}::text))
      LIMIT 20`;
    const name = compactName(`${input.name} ${input.firstName ?? ''}`);
    return rows.filter((r) => r.byId || compactName(`${r.name} ${r.firstName ?? ''}`) === name).map(({ byId, ...r }) => ({ ...r, reason: byId ? 'ID_NUMBER' : 'PHONE_AND_NAME' }));
  }

  private async createInTx(tx: Tx, user: AuthUser, input: PartyInput, ignoreDuplicates: boolean) {
    if (input.clientId) await this.assertClient(input.clientId);
    if (!ignoreDuplicates) {
      const duplicates = await this.findDuplicates(tx, input);
      if (duplicates.length) throw new ConflictException({ error: 'DUPLICATE_PARTY', message: 'Une partie semblable existe déjà dans le référentiel', duplicates });
    }
    const [row] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES ('PARTY', 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    const party = await tx.party.create({
      data: {
        code: partyCode(row.lastValue),
        type: input.type,
        name: input.name.trim(),
        firstName: input.firstName ?? null,
        birthDate: input.birthDate ?? null,
        birthPlace: input.birthPlace ?? null,
        idType: input.idType ?? null,
        idNumber: input.idNumber ?? null,
        phone: input.phone ?? null,
        email: input.email ?? null,
        address: input.address ?? null,
        clientId: input.clientId ?? null,
        notes: input.notes ?? null,
        createdById: user.id,
      },
    });
    await this.events.append(tx, { eventType: EventTypes.PARTY_CREATED, entityType: 'PARTY', entityId: party.id, newState: { code: party.code, type: party.type, name: displayName(party), idNumber: party.idNumber, phone: party.phone, duplicatesIgnored: ignoreDuplicates } });
    return party;
  }
}
