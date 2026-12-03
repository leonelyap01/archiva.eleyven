import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { StorageService } from '../../common/storage/storage.service';
import { QuotaService } from '../../common/tenancy/quota.service';
import { AuthUser, hasPermission } from '../auth/auth.types';
import { NotificationsService } from '../notifications/notifications.service';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { inspectPdfA } from '../workflow/archive-rules';

export interface UploadedFile {
  originalname: string;
  mimetype: string;
  size: number;
  buffer: Buffer;
}

/** Prise de vue sur le terrain : position du téléphone et date de capture (L9). */
export interface CaptureInfo {
  lat: number;
  lng: number;
  accuracyM?: number | null;
  capturedAt?: Date | null;
}

export interface CreateDocumentInput {
  title: string;
  classCode: string;
  description?: string | null;
  confidential?: boolean;
  stepId?: string | null;
  /** Plan rattaché à un objet foncier du dossier (CDC §16). */
  landObjectId?: string | null;
  correctionOfObservationId?: string | null;
  comment?: string | null;
  capture?: CaptureInfo | null;
}

const versionInclude = {
  uploadedBy: { select: userPublicSelect },
  validatedBy: { select: userPublicSelect },
  correctionOf: { select: { id: true, code: true, severity: true, status: true } },
} satisfies Prisma.DocumentVersionInclude;

export const documentInclude = {
  class: { select: refSelect },
  step: { select: { id: true, position: true, name: true } },
  landObject: { select: { id: true, reference: true, type: true, name: true } },
  createdBy: { select: userPublicSelect },
  deletedBy: { select: userPublicSelect },
  versions: { orderBy: { version: 'desc' }, include: versionInclude },
} satisfies Prisma.DocumentInclude;

/** GED (CDC §13) : dossier documentaire unique, versions immuables, empreintes, accès journalisés. */
@Injectable()
export class DocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly quotas: QuotaService,
  ) {}

  // --- Classes documentaires -----------------------------------------------------

  listClasses(includeInactive = false) {
    return this.prisma.documentClass.findMany({ where: includeInactive ? {} : { active: true }, orderBy: { name: 'asc' }, include: { _count: { select: { documents: true } } } });
  }

  async createClass(input: { code: string; name: string; description?: string | null; retentionYears?: number | null; confidentialByDefault?: boolean }) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.documentClass.create({ data: { ...input, code: input.code.toUpperCase() } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'DOCUMENT_CLASS', entityId: row.id, newState: row });
      return row;
    });
  }

  async updateClass(id: string, patch: Partial<{ name: string; description: string | null; retentionYears: number | null; confidentialByDefault: boolean; active: boolean }>) {
    const before = await this.prisma.documentClass.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Classe documentaire introuvable' });
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.documentClass.update({ where: { id }, data: patch });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'DOCUMENT_CLASS', entityId: id, oldState: diff.old, newState: diff.new });
      return row;
    });
  }

  // --- Documents -----------------------------------------------------------------

  async list(user: AuthUser, dossierId: string, q: { includeDeleted?: boolean; classCode?: string; stepId?: string }) {
    await this.scope.assertDossierAccess(user, dossierId);
    const rows = await this.prisma.document.findMany({
      where: { dossierId, ...(q.includeDeleted ? {} : { deletedAt: null }), ...(q.classCode ? { class: { code: q.classCode } } : {}), ...(q.stepId ? { stepId: q.stepId } : {}) },
      orderBy: [{ class: { name: 'asc' } }, { createdAt: 'desc' }],
      include: { ...documentInclude, versions: { orderBy: { version: 'desc' }, take: 1, include: versionInclude } },
    });
    const canSeeConfidential = this.canSeeConfidential(user);
    return rows
      .filter((d) => !d.confidential || canSeeConfidential || d.createdById === user.id)
      .map((d) => ({ ...d, currentVersion: d.versions[0] ?? null, versions: undefined }));
  }

  async get(user: AuthUser, id: string) {
    const doc = await this.prisma.document.findUnique({ where: { id }, include: documentInclude });
    if (!doc) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Document introuvable' });
    await this.scope.assertDossierAccess(user, doc.dossierId);
    this.assertConfidential(user, doc);
    return doc;
  }

  async create(user: AuthUser, dossierId: string, input: CreateDocumentInput, file: UploadedFile) {
    await this.scope.assertDossierAccess(user, dossierId);
    await this.assertFile(file);
    const cls = await this.prisma.documentClass.findFirst({ where: { code: input.classCode.toUpperCase(), active: true } });
    if (!cls) throw new BadRequestException({ error: 'INVALID_CLASS', message: 'Classe documentaire inexistante ou inactive' });
    if (input.stepId) {
      const step = await this.prisma.dossierStep.findFirst({ where: { id: input.stepId, dossierId }, select: { id: true } });
      if (!step) throw new BadRequestException({ error: 'INVALID_STEP', message: 'Étape inexistante pour ce dossier' });
    }
    const observation = await this.resolveObservation(dossierId, input.correctionOfObservationId);
    await this.assertLandObject(dossierId, input.landObjectId);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { reference: true, title: true } });

    return this.prisma.$transaction(async (tx) => {
      const doc = await tx.document.create({
        data: { dossierId, stepId: input.stepId ?? null, classId: cls.id, landObjectId: input.landObjectId ?? null, title: input.title, description: input.description ?? null, confidential: input.confidential ?? cls.confidentialByDefault, createdById: user.id, versionCount: 1 },
      });
      const version = await this.storeVersion(tx, doc.id, dossierId, 1, file, user, input.comment ?? null, observation?.id ?? null, input.capture ?? null);
      await tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, {
        eventType: EventTypes.DOCUMENT_CREATED,
        entityType: 'DOCUMENT',
        entityId: doc.id,
        dossierId,
        newState: { title: doc.title, class: cls.code, confidential: doc.confidential, version: 1, fileName: version.fileName, size: version.size, sha256: version.sha256, correctionOf: observation?.code, capture: input.capture ?? undefined },
      });
      if (observation) await this.onCorrectionUploaded(tx, user, observation, dossier.reference, doc.title, version.version, dossierId);
      return tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: documentInclude });
    });
  }

  async addVersion(user: AuthUser, documentId: string, input: { comment?: string | null; correctionOfObservationId?: string | null }, file: UploadedFile) {
    const doc = await this.get(user, documentId);
    if (doc.deletedAt) throw new ConflictException({ error: 'DOCUMENT_DELETED', message: 'Document supprimé : impossible d’ajouter une version' });
    await this.assertFile(file);
    const observation = await this.resolveObservation(doc.dossierId, input.correctionOfObservationId);
    const previous = doc.versions[0];
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: doc.dossierId }, select: { reference: true } });

    return this.prisma.$transaction(async (tx) => {
      const next = doc.versionCount + 1;
      const version = await this.storeVersion(tx, doc.id, doc.dossierId, next, file, user, input.comment ?? null, observation?.id ?? null);
      await tx.document.update({ where: { id: doc.id }, data: { versionCount: next } });
      await tx.dossier.update({ where: { id: doc.dossierId }, data: { lastActivityAt: new Date() } });
      await this.events.append(tx, {
        eventType: EventTypes.DOCUMENT_VERSION_ADDED,
        entityType: 'DOCUMENT',
        entityId: doc.id,
        dossierId: doc.dossierId,
        oldState: previous ? { version: previous.version, sha256: previous.sha256, fileName: previous.fileName } : undefined,
        newState: { version: next, sha256: version.sha256, fileName: version.fileName, size: version.size, correctionOf: observation?.code },
        reason: input.comment,
      });
      if (observation) await this.onCorrectionUploaded(tx, user, observation, dossier.reference, doc.title, next, doc.dossierId);
      return tx.document.findUniqueOrThrow({ where: { id: doc.id }, include: documentInclude });
    });
  }

  async update(user: AuthUser, id: string, patch: { title?: string; description?: string | null; classCode?: string; confidential?: boolean; landObjectId?: string | null }) {
    const doc = await this.get(user, id);
    if (doc.deletedAt) throw new ConflictException({ error: 'DOCUMENT_DELETED', message: 'Document supprimé' });
    const data: Prisma.DocumentUpdateInput = {};
    if (patch.title !== undefined) data.title = patch.title;
    if (patch.description !== undefined) data.description = patch.description;
    if (patch.confidential !== undefined) data.confidential = patch.confidential;
    if (patch.landObjectId !== undefined) {
      await this.assertLandObject(doc.dossierId, patch.landObjectId);
      data.landObject = patch.landObjectId ? { connect: { id: patch.landObjectId } } : { disconnect: true };
    }
    if (patch.classCode) {
      const cls = await this.prisma.documentClass.findFirst({ where: { code: patch.classCode.toUpperCase(), active: true } });
      if (!cls) throw new BadRequestException({ error: 'INVALID_CLASS', message: 'Classe documentaire inexistante ou inactive' });
      data.class = { connect: { id: cls.id } };
    }
    const diff = diffStates({ title: doc.title, description: doc.description, confidential: doc.confidential, classCode: doc.class.code, landObjectId: doc.landObjectId }, { ...patch, classCode: patch.classCode?.toUpperCase() });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.document.update({ where: { id }, data, include: documentInclude });
      await this.events.append(tx, { eventType: EventTypes.DOCUMENT_UPDATED, entityType: 'DOCUMENT', entityId: id, dossierId: doc.dossierId, oldState: diff.old, newState: diff.new });
      return updated;
    });
  }

  /** Suppression logique (RM-013) : le fichier et ses versions restent conservés. */
  async remove(user: AuthUser, id: string, reason: string) {
    const doc = await this.get(user, id);
    if (doc.deletedAt) return doc;
    if (doc.versions.some((v) => v.validatedAt)) throw new ConflictException({ error: 'DOCUMENT_VALIDATED', message: 'Un document contenant une version validée ne peut pas être supprimé' });
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.document.update({ where: { id }, data: { deletedAt: new Date(), deletedById: user.id, deleteReason: reason }, include: documentInclude });
      await this.events.append(tx, { eventType: EventTypes.DOCUMENT_DELETED, entityType: 'DOCUMENT', entityId: id, dossierId: doc.dossierId, oldState: { title: doc.title, versions: doc.versionCount }, newState: { deleted: true }, reason });
      return updated;
    });
  }

  /** Validation / signature interne d'une version (CDC §13) — liée à l'empreinte du fichier. */
  async validateVersion(user: AuthUser, documentId: string, version: number, comment?: string | null) {
    const doc = await this.get(user, documentId);
    const v = doc.versions.find((x) => x.version === version);
    if (!v) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Version introuvable' });
    if (v.validatedAt) throw new ConflictException({ error: 'ALREADY_VALIDATED', message: `Version déjà validée par ${v.validatedBy?.firstName} ${v.validatedBy?.lastName}` });
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: doc.dossierId }, select: { reference: true } });
    return this.prisma.$transaction(async (tx) => {
      await tx.documentVersion.update({ where: { id: v.id }, data: { validatedAt: new Date(), validatedById: user.id, validationComment: comment ?? null } });
      await this.events.append(tx, { eventType: EventTypes.DOCUMENT_VALIDATED, entityType: 'DOCUMENT_VERSION', entityId: v.id, dossierId: doc.dossierId, newState: { documentId, title: doc.title, version, sha256: v.sha256, fileName: v.fileName }, reason: comment });
      await this.notifications.notify(tx, { userIds: [v.uploadedById], excludeUserId: user.id, category: 'VALIDATION', type: 'DOCUMENT.VALIDATED', title: `Document validé — ${dossier.reference}`, body: `« ${doc.title} » version ${version} validée par ${user.firstName} ${user.lastName}.${comment ? `\n${comment}` : ''}`, link: `/dossiers/${doc.dossierId}?tab=documents`, dossierId: doc.dossierId });
      return tx.document.findUniqueOrThrow({ where: { id: documentId }, include: documentInclude });
    });
  }

  /** Téléchargement journalisé (accès sensible, CDC §13). */
  async download(user: AuthUser, documentId: string, version: number) {
    const doc = await this.get(user, documentId);
    const v = doc.versions.find((x) => x.version === version);
    if (!v) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Version introuvable' });
    await this.events.appendNow({ eventType: EventTypes.DOCUMENT_DOWNLOADED, entityType: 'DOCUMENT_VERSION', entityId: v.id, dossierId: doc.dossierId, newState: { documentId, title: doc.title, version, fileName: v.fileName, confidential: doc.confidential } });
    return { stream: this.storage.stream(v.storageKey), fileName: v.fileName, mimeType: v.mimeType, size: v.size, sha256: v.sha256 };
  }

  // --- Internes ------------------------------------------------------------------

  private async storeVersion(tx: Tx, documentId: string, dossierId: string, version: number, file: UploadedFile, user: AuthUser, comment: string | null, correctionOfObservationId: string | null, capture: CaptureInfo | null = null) {
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');
    const pdfa = inspectPdfA(file.buffer, file.mimetype);
    const ext = path.extname(file.originalname).slice(0, 12).replace(/[^.a-zA-Z0-9]/g, '');
    const storageKey = `${dossierId}/${documentId}/v${version}-${randomUUID()}${ext}`;
    const row = await tx.documentVersion.create({
      data: {
        documentId,
        version,
        fileName: sanitizeName(file.originalname),
        mimeType: file.mimetype.slice(0, 120),
        size: file.size,
        sha256,
        storageKey,
        uploadedById: user.id,
        comment,
        correctionOfObservationId,
        pdfACompliant: pdfa.pdfA,
        pdfAConformance: pdfa.label,
        ...(capture ? { captureLat: capture.lat, captureLng: capture.lng, captureAccuracyM: capture.accuracyM ?? null, capturedAt: capture.capturedAt ?? null } : {}),
      },
    });
    // Écriture après l'insertion : si le stockage échoue, la transaction est annulée (aucune version fantôme).
    await this.storage.put(storageKey, file.buffer);
    return row;
  }

  private async assertFile(file: UploadedFile | undefined): Promise<void> {
    if (!file || !file.buffer?.length) throw new BadRequestException({ error: 'FILE_REQUIRED', message: 'Fichier manquant (champ « file »)' });
    const max = await this.settings.getNumber('documents.max_size_mb');
    if (file.size > max * 1024 * 1024) throw new PayloadTooLargeException({ error: 'FILE_TOO_LARGE', message: `Fichier trop volumineux (max ${max} Mo)` });
    await this.quotas.assertStorageFor(file.size);
  }

  /** Un plan ne peut être rattaché qu'à un objet foncier lié au dossier. */
  private async assertLandObject(dossierId: string, landObjectId?: string | null): Promise<void> {
    if (!landObjectId) return;
    const link = await this.prisma.dossierLandObject.findUnique({ where: { dossierId_landObjectId: { dossierId, landObjectId } } });
    if (!link) throw new BadRequestException({ error: 'INVALID_LAND_OBJECT', message: 'Objet foncier non lié à ce dossier' });
  }

  private async resolveObservation(dossierId: string, observationId?: string | null) {
    if (!observationId) return null;
    const obs = await this.prisma.observation.findFirst({ where: { id: observationId, dossierId } });
    if (!obs) throw new BadRequestException({ error: 'INVALID_OBSERVATION', message: 'Observation inexistante pour ce dossier' });
    if (obs.status === 'CLOTUREE' || obs.status === 'VERIFIEE') throw new ConflictException({ error: 'OBSERVATION_CLOSED', message: `L’observation ${obs.code} est déjà ${obs.status.toLowerCase()}` });
    return obs;
  }

  private async onCorrectionUploaded(tx: Tx, user: AuthUser, observation: { id: string; code: string; status: string; raisedById: string }, reference: string, title: string, version: number, dossierId: string) {
    if (observation.status === 'OUVERTE') await tx.observation.update({ where: { id: observation.id }, data: { status: 'EN_CORRECTION' } });
    await this.notifications.notify(tx, { userIds: [observation.raisedById], excludeUserId: user.id, category: 'CONTROLE', type: 'DOCUMENT.CORRECTION_UPLOADED', title: `Version corrigée déposée pour ${observation.code} — ${reference}`, body: `« ${title} » version ${version} par ${user.firstName} ${user.lastName}.`, link: `/dossiers/${dossierId}?tab=qualite`, dossierId });
  }

  private canSeeConfidential(user: AuthUser): boolean {
    return hasPermission(user, 'document.confidential');
  }

  private assertConfidential(user: AuthUser, doc: { confidential: boolean; createdById: string }): void {
    if (doc.confidential && !this.canSeeConfidential(user) && doc.createdById !== user.id) {
      throw new ForbiddenException({ error: 'CONFIDENTIAL', message: 'Document confidentiel : habilitation requise' });
    }
  }
}

function sanitizeName(name: string): string {
  return name.replace(/[\\/:*?"<>| -]/g, '_').slice(0, 200) || 'fichier';
}
