import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { LandObjectRole, LandObjectType, MapLayerType, ParcelNature, Prisma } from '@prisma/client';
import { diffStates, EventLogService, EventTypes } from '../../common/events/event-log.service';
import { PrismaService, Tx } from '../../common/prisma/prisma.service';
import { refSelect, userPublicSelect } from '../../common/selects';
import { paged, Pagination, skipTake } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { ScopeService } from '../scope/scope.service';
import { SettingsService } from '../settings/settings.service';
import { DEFAULT_REF_PATTERNS, invalidRefs, normalizeOfficialRef, OfficialRefKind, ParcelAlert, parcelArchivaId, significantOverlap, sortAlerts } from './parcel-rules';
import { Bbox, featureReference, GeoJSONFeature, GeoJSONGeometry, landTypeFromGeometry, normalizeFeatureCollection, toFeature, toFeatureCollection } from './geo-rules';

const num = (d: Prisma.Decimal | number | null | undefined): number | null => (d === null || d === undefined ? null : Number(d));

interface Inspection {
  geojson: unknown;
  geometryType: string;
  areaSqm: number;
  perimeterM: number;
  lat: number;
  lng: number;
}

export interface LandObjectInput {
  reference: string;
  type?: LandObjectType | null;
  name?: string | null;
  region?: string | null;
  department?: string | null;
  district?: string | null;
  locality?: string | null;
  declaredAreaSqm?: number | null;
  notes?: string | null;
  titleNumber?: string | null;
  acdNumber?: string | null;
  landCertificate?: string | null;
  allocationLetter?: string | null;
  blockNumber?: string | null;
  lotNumber?: string | null;
  cadastralRef?: string | null;
  nature?: ParcelNature | null;
  legalStatus?: string | null;
  sourceCrs?: string | null;
  parentId?: string | null;
  geometry?: GeoJSONGeometry | null;
  source?: string | null;
  dossierId?: string | null;
  role?: LandObjectRole | null;
}

const OFFICIAL_FIELDS: OfficialRefKind[] = ['titleNumber', 'acdNumber', 'landCertificate', 'allocationLetter', 'blockNumber', 'lotNumber', 'cadastralRef'];
const ACTIVE_DOSSIER: Prisma.DossierWhereInput = { status: { in: ['EN_QUALIFICATION', 'EN_COURS'] } };

/** Références officielles saisies, sous leur forme canonique (comparaisons et contrôles de doublons). */
function normalizedRefs<T extends Partial<Record<OfficialRefKind, string | null | undefined>>>(input: T): Partial<Record<OfficialRefKind, string | null>> {
  const out: Partial<Record<OfficialRefKind, string | null>> = {};
  for (const f of OFFICIAL_FIELDS) if (input[f] !== undefined) out[f] = f === 'allocationLetter' || f === 'cadastralRef' ? (input[f]?.trim() || null) : normalizeOfficialRef(f, input[f]);
  return out;
}

const objectInclude = {
  parent: { select: { id: true, reference: true, archivaId: true } },
  children: { where: { archivedAt: null }, select: { id: true, reference: true, archivaId: true, type: true }, orderBy: { reference: 'asc' } },
  createdBy: { select: userPublicSelect },
  archivedBy: { select: userPublicSelect },
  dossiers: { include: { dossier: { select: { id: true, reference: true, title: true, status: true } }, linkedBy: { select: userPublicSelect } }, orderBy: { linkedAt: 'asc' } },
  versions: { orderBy: { version: 'desc' }, include: { createdBy: { select: userPublicSelect } } },
  documents: { where: { deletedAt: null }, select: { id: true, title: true, versionCount: true, class: { select: refSelect } } },
} satisfies Prisma.LandObjectInclude;

/** SIG (M10, CDC §16) : objets fonciers, géométries versionnées, carte, recherche, import/export. */
@Injectable()
export class SigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventLogService,
    private readonly scope: ScopeService,
    private readonly settings: SettingsService,
  ) {}

  // --- Configuration carte & couches ----------------------------------------------

  async config() {
    const [lat, lng, zoom, layers] = await Promise.all([this.settings.getNumber('sig.default_lat'), this.settings.getNumber('sig.default_lng'), this.settings.getNumber('sig.default_zoom'), this.listLayers()]);
    return { center: { lat, lng }, zoom, layers };
  }

  listLayers(includeInactive = false) {
    return this.prisma.mapLayer.findMany({ where: includeInactive ? {} : { active: true }, orderBy: [{ isBaseLayer: 'desc' }, { position: 'asc' }] });
  }

  async createLayer(input: { code: string; name: string; type: MapLayerType; url: string; attribution?: string | null; isBaseLayer?: boolean; opacity?: number; position?: number; minZoom?: number | null; maxZoom?: number | null }) {
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.mapLayer.create({ data: { ...input, code: input.code.toUpperCase() } });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_CREATED, entityType: 'MAP_LAYER', entityId: row.id, newState: { code: row.code, name: row.name, type: row.type, url: row.url } });
      return row;
    });
  }

  async updateLayer(id: string, patch: Partial<{ name: string; type: MapLayerType; url: string; attribution: string | null; isBaseLayer: boolean; opacity: number; position: number; minZoom: number | null; maxZoom: number | null; active: boolean }>) {
    const before = await this.prisma.mapLayer.findUnique({ where: { id } });
    if (!before) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Couche introuvable' });
    const diff = diffStates(before as unknown as Record<string, unknown>, patch);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.mapLayer.update({ where: { id }, data: patch });
      await this.events.append(tx, { eventType: EventTypes.ADMIN_UPDATED, entityType: 'MAP_LAYER', entityId: id, oldState: diff.old, newState: diff.new });
      return row;
    });
  }

  // --- Objets fonciers ----------------------------------------------------------------

  async create(user: AuthUser, input: LandObjectInput) {
    if (input.dossierId) await this.scope.assertDossierAccess(user, input.dossierId);
    const inspection = input.geometry ? await this.inspect(this.prisma, input.geometry) : null;
    if (input.parentId) await this.assertObjectAccess(user, input.parentId);
    const created = await this.prisma.$transaction(async (tx) => {
      const obj = await tx.landObject.create({
        data: {
          archivaId: await this.nextArchivaId(tx),
          ...normalizedRefs(input),
          nature: input.nature ?? null,
          legalStatus: input.legalStatus ?? null,
          sourceCrs: input.sourceCrs ?? null,
          parentId: input.parentId ?? null,
          reference: input.reference.trim(),
          type: input.type ?? (inspection ? landTypeFromGeometry(inspection.geometryType) : 'PARCELLE'),
          name: input.name ?? null,
          region: input.region ?? null,
          department: input.department ?? null,
          district: input.district ?? null,
          locality: input.locality ?? null,
          declaredAreaSqm: input.declaredAreaSqm ?? null,
          notes: input.notes ?? null,
          createdById: user.id,
        },
      });
      await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_CREATED, entityType: 'LAND_OBJECT', entityId: obj.id, dossierId: input.dossierId ?? null, newState: { archivaId: obj.archivaId, reference: obj.reference, type: obj.type, name: obj.name, locality: obj.locality, declaredAreaSqm: input.declaredAreaSqm ?? null, titleNumber: obj.titleNumber, acdNumber: obj.acdNumber, landCertificate: obj.landCertificate, nature: obj.nature } });
      if (input.geometry) await this.addVersionInTx(tx, user, obj.id, input.geometry, inspection!, input.source ?? null, null, input.dossierId ?? null);
      if (input.dossierId) await this.linkInTx(tx, user, input.dossierId, obj.id, input.role ?? 'PRINCIPAL');
      return obj;
    });
    return this.get(user, created.id);
  }

  async get(user: AuthUser, id: string) {
    await this.assertObjectAccess(user, id);
    const obj = await this.prisma.landObject.findUniqueOrThrow({ where: { id }, include: objectInclude });
    return { ...this.serialize(obj), alerts: await this.alerts(user, id) };
  }

  async update(user: AuthUser, id: string, patch: Partial<Omit<LandObjectInput, 'geometry' | 'source' | 'dossierId' | 'role'>>) {
    const before = await this.assertObjectAccess(user, id);
    if (before.archivedAt) throw new ConflictException({ error: 'ARCHIVED', message: 'Objet foncier archivé' });
    if (patch.parentId) {
      if (patch.parentId === id) throw new BadRequestException({ error: 'INVALID_PARENT', message: 'Une parcelle ne peut pas être sa propre parcelle mère' });
      await this.assertObjectAccess(user, patch.parentId);
    }
    const data = Object.fromEntries(Object.entries({ ...patch, ...normalizedRefs(patch) }).filter(([, v]) => v !== undefined)) as Prisma.LandObjectUncheckedUpdateInput;
    const diff = diffStates(before as unknown as Record<string, unknown>, data as Record<string, unknown>);
    await this.prisma.$transaction(async (tx) => {
      await tx.landObject.update({ where: { id }, data });
      if (Object.keys(diff.new).length) await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_UPDATED, entityType: 'LAND_OBJECT', entityId: id, oldState: diff.old, newState: diff.new });
    });
    return this.get(user, id);
  }

  async archive(user: AuthUser, id: string, reason: string) {
    const obj = await this.assertObjectAccess(user, id);
    if (obj.archivedAt) return this.get(user, id);
    await this.prisma.$transaction(async (tx) => {
      await tx.landObject.update({ where: { id }, data: { archivedAt: new Date(), archivedById: user.id, archiveReason: reason } });
      await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_ARCHIVED, entityType: 'LAND_OBJECT', entityId: id, oldState: { reference: obj.reference }, newState: { archived: true }, reason });
    });
    return this.get(user, id);
  }

  /** Nouvelle version de géométrie (historique conservé, CDC §16). */
  async addVersion(user: AuthUser, id: string, input: { geometry: GeoJSONGeometry; source?: string | null; comment?: string | null }) {
    const obj = await this.assertObjectAccess(user, id);
    if (obj.archivedAt) throw new ConflictException({ error: 'ARCHIVED', message: 'Objet foncier archivé' });
    const inspection = await this.inspect(this.prisma, input.geometry);
    await this.prisma.$transaction((tx) => this.addVersionInTx(tx, user, id, input.geometry, inspection, input.source ?? null, input.comment ?? null, null));
    return this.get(user, id);
  }

  // --- Liens dossier ↔ objet ----------------------------------------------------------

  async listForDossier(user: AuthUser, dossierId: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const links = await this.prisma.dossierLandObject.findMany({ where: { dossierId }, include: { landObject: { include: { ...objectInclude, versions: { orderBy: { version: 'desc' }, take: 1, include: { createdBy: { select: userPublicSelect } } } } }, linkedBy: { select: userPublicSelect } }, orderBy: { linkedAt: 'asc' } });
    return Promise.all(links.map(async (l) => ({ role: l.role, linkedAt: l.linkedAt, linkedBy: l.linkedBy, landObject: { ...this.serialize(l.landObject), alerts: await this.alerts(user, l.landObjectId) } })));
  }

  // --- Fiche parcelle : alertes de cohérence (EF-FO-03) et chronologie (EF-FO-02) ------------------

  /**
   * Alertes de cohérence d'une parcelle : même référence officielle sur une autre fiche, plusieurs procédures actives,
   * litige déclaré, référence au format invalide, chevauchement d'emprises. Les dossiers hors du périmètre de
   * l'utilisateur sont comptés sans être nommés.
   */
  async alerts(user: AuthUser, id: string): Promise<ParcelAlert[]> {
    const obj = await this.prisma.landObject.findUniqueOrThrow({ where: { id }, select: { id: true, reference: true, archivaId: true, titleNumber: true, acdNumber: true, landCertificate: true, allocationLetter: true, blockNumber: true, lotNumber: true, cadastralRef: true, parentId: true, computedAreaSqm: true, archivedAt: true } });
    const alerts: ParcelAlert[] = [];
    const scope = await this.scope.forUser(user);
    const visibleWhere = this.scope.dossierWhere(scope, user);
    const name = async (ids: string[]) => {
      const visible = await this.prisma.dossier.findMany({ where: { AND: [{ id: { in: ids } }, visibleWhere] }, select: { id: true, reference: true, title: true, state: true } });
      return { visible, hidden: ids.length - visible.length };
    };
    const hiddenNote = (n: number) => (n ? ` (dont ${n} hors de votre périmètre)` : '');

    // 1. Même référence officielle sur une autre fiche.
    const refs = [['titleNumber', obj.titleNumber], ['acdNumber', obj.acdNumber], ['landCertificate', obj.landCertificate]].filter(([, v]) => v) as [OfficialRefKind, string][];
    if (refs.length) {
      const twins = await this.prisma.landObject.findMany({ where: { id: { not: id }, archivedAt: null, OR: refs.map(([f, v]) => ({ [f]: v })) }, select: { id: true, reference: true, archivaId: true } });
      if (twins.length) alerts.push({ code: 'DUPLICATE_REFERENCE', severity: 'WARNING', message: `${twins.length} autre(s) fiche(s) parcelle porte(nt) la même référence officielle`, landObjects: twins });
    }

    // 2. Procédures concurrentes : plusieurs dossiers actifs sur la parcelle (liés, ou citant la même référence).
    const linkedActive = await this.prisma.dossierLandObject.findMany({ where: { landObjectId: id, role: { in: ['PRINCIPAL', 'RESULTAT'] }, dossier: ACTIVE_DOSSIER }, select: { dossierId: true } });
    const refStrings = [obj.reference, ...refs.map(([, v]) => v)].filter(Boolean);
    const citing = await this.prisma.dossier.findMany({ where: { AND: [ACTIVE_DOSSIER, { OR: refStrings.map((r) => ({ landReference: { equals: r, mode: 'insensitive' as const } })) }] }, select: { id: true } });
    const activeIds = [...new Set([...linkedActive.map((l) => l.dossierId), ...citing.map((c) => c.id)])];
    if (activeIds.length > 1) {
      const { visible, hidden } = await name(activeIds);
      alerts.push({ code: 'CONCURRENT_PROCEDURE', severity: 'WARNING', message: `${activeIds.length} dossiers actifs concernent cette parcelle${hiddenNote(hidden)}`, dossiers: visible });
    }

    // 3. Litige déclaré sur un dossier de la parcelle (E22).
    const disputed = await this.prisma.dossierLandObject.findMany({ where: { landObjectId: id, dossier: { state: 'LITIGE' } }, select: { dossierId: true } });
    if (disputed.length) {
      const { visible, hidden } = await name(disputed.map((d) => d.dossierId));
      alerts.push({ code: 'DISPUTE', severity: 'CRITICAL', message: `Opposition ou litige déclaré sur ${disputed.length} dossier(s) de la parcelle${hiddenNote(hidden)} : actes de transfert et de délivrance à suspendre`, dossiers: visible });
    }

    // 4. Références au format invalide.
    const patterns = { ...DEFAULT_REF_PATTERNS };
    for (const f of ['titleNumber', 'acdNumber', 'landCertificate'] as const) {
      const p = await this.settings.get<string>(`parcel.format.${f}`);
      if (typeof p === 'string' && p.trim()) patterns[f] = p.trim();
    }
    const bad = invalidRefs({ titleNumber: obj.titleNumber, acdNumber: obj.acdNumber, landCertificate: obj.landCertificate, blockNumber: obj.blockNumber, lotNumber: obj.lotNumber }, patterns);
    if (bad.length) alerts.push({ code: 'INVALID_FORMAT', severity: 'INFO', message: `Format inhabituel : ${bad.map((b) => `${b.label} « ${b.value} »`).join(', ')}` });

    // 5. Chevauchement d'emprises avec une autre parcelle (hors parcelle mère et lots issus).
    const overlaps = await this.prisma.$queryRaw<{ id: string; reference: string; archivaId: string | null; area: number | null; overlap: number }[]>`
      SELECT o.id, o.reference, o."archivaId", o."computedAreaSqm"::float8 AS area,
             ST_Area(ST_Intersection(o.geom, me.geom)::geography)::float8 AS overlap
      FROM land_objects me JOIN land_objects o ON o.id <> me.id AND o.geom && me.geom
      WHERE me.id = ${id}::uuid AND me.geom IS NOT NULL AND o.geom IS NOT NULL AND o."archivedAt" IS NULL
        AND GeometryType(me.geom) IN ('POLYGON', 'MULTIPOLYGON') AND GeometryType(o.geom) IN ('POLYGON', 'MULTIPOLYGON')
        AND o.type IN ('PARCELLE', 'LOT', 'EMPRISE')
        AND (me."parentId" IS NULL OR o.id <> me."parentId") AND (o."parentId" IS NULL OR o."parentId" <> me.id)
        AND ST_Intersects(o.geom, me.geom)
      LIMIT 20`;
    const myArea = num(obj.computedAreaSqm);
    const significant = overlaps.filter((o) => significantOverlap(o.overlap, myArea, o.area));
    if (significant.length) alerts.push({ code: 'OVERLAP', severity: 'WARNING', message: `L’emprise chevauche ${significant.length} autre(s) parcelle(s)`, landObjects: significant.map((o) => ({ id: o.id, reference: o.reference, archivaId: o.archivaId, overlapSqm: Math.round(o.overlap * 100) / 100 })) });

    return sortAlerts(alerts);
  }

  /** Chronologie de la parcelle : ses propres événements et ceux des dossiers liés visibles par l'utilisateur. */
  async timeline(user: AuthUser, id: string) {
    await this.assertObjectAccess(user, id);
    const links = await this.prisma.dossierLandObject.findMany({ where: { landObjectId: id }, select: { dossierId: true } });
    const partyLinks = await this.prisma.dossierParty.findMany({ where: { landObjectId: id }, select: { dossierId: true } });
    const allIds = [...new Set([...links, ...partyLinks].map((l) => l.dossierId))];
    const scope = await this.scope.forUser(user);
    const visible = allIds.length ? await this.prisma.dossier.findMany({ where: { AND: [{ id: { in: allIds } }, this.scope.dossierWhere(scope, user)] }, select: { id: true, reference: true, title: true } }) : [];
    const byId = new Map(visible.map((d) => [d.id, d]));
    const dossierTypes = ['DOSSIER.CREATED', 'DOSSIER.QUALIFIED', 'DOSSIER.STATE_CHANGED', 'DOSSIER.CANCELLED', 'DOSSIER.REOPENED', 'DOCUMENT.VALIDATED', 'PARTY.ADDED_TO_DOSSIER', 'PARTY.REMOVED_FROM_DOSSIER'];
    const events = await this.prisma.event.findMany({
      where: { OR: [{ entityType: 'LAND_OBJECT', entityId: id }, ...(visible.length ? [{ dossierId: { in: visible.map((d) => d.id) }, eventType: { in: dossierTypes } }] : [])] },
      orderBy: { seq: 'asc' },
      take: 1000,
    });
    const actorIds = [...new Set(events.map((e) => e.actorId).filter((a): a is string => !!a))];
    const actors = new Map((await this.prisma.user.findMany({ where: { id: { in: actorIds } }, select: userPublicSelect })).map((u) => [u.id, u]));
    return {
      hiddenDossiers: allIds.length - visible.length,
      events: events.map((e) => ({ id: e.id, seq: Number(e.seq), eventType: e.eventType, entityType: e.entityType, occurredAt: e.occurredAt, actor: e.actorId ? (actors.get(e.actorId) ?? null) : null, oldState: e.oldState, newState: e.newState, reason: e.reason, dossier: e.dossierId ? (byId.get(e.dossierId) ?? null) : null })),
    };
  }

  async link(user: AuthUser, dossierId: string, landObjectId: string, role: LandObjectRole) {
    await this.scope.assertDossierAccess(user, dossierId);
    const obj = await this.prisma.landObject.findUnique({ where: { id: landObjectId } });
    if (!obj || obj.archivedAt) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Objet foncier introuvable ou archivé' });
    await this.prisma.$transaction((tx) => this.linkInTx(tx, user, dossierId, landObjectId, role));
    return this.listForDossier(user, dossierId);
  }

  async unlink(user: AuthUser, dossierId: string, landObjectId: string, reason: string) {
    await this.scope.assertDossierAccess(user, dossierId);
    const link = await this.prisma.dossierLandObject.findUnique({ where: { dossierId_landObjectId: { dossierId, landObjectId } }, include: { landObject: { select: { reference: true } } } });
    if (!link) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Lien introuvable' });
    const docs = await this.prisma.document.count({ where: { dossierId, landObjectId, deletedAt: null } });
    if (docs) throw new ConflictException({ error: 'HAS_DOCUMENTS', message: 'Des plans du dossier sont rattachés à cet objet : détachez-les d’abord' });
    await this.prisma.$transaction(async (tx) => {
      await tx.dossierLandObject.delete({ where: { dossierId_landObjectId: { dossierId, landObjectId } } });
      await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_UNLINKED, entityType: 'LAND_OBJECT', entityId: landObjectId, dossierId, oldState: { reference: link.landObject.reference, role: link.role }, newState: { linked: false }, reason });
    });
    return this.listForDossier(user, dossierId);
  }

  // --- Recherche par zone ou identifiant foncier ---------------------------------------

  async search(user: AuthUser, q: Pagination & { q?: string; bbox?: Bbox | null; type?: LandObjectType; includeArchived?: boolean }) {
    const visibility = await this.visibilitySql(user);
    const conditions: Prisma.Sql[] = [visibility];
    if (!q.includeArchived) conditions.push(Prisma.sql`lo."archivedAt" IS NULL`);
    if (q.type) conditions.push(Prisma.sql`lo.type = ${q.type}::"LandObjectType"`);
    if (q.q) {
      const like = `%${q.q}%`;
      conditions.push(Prisma.sql`(lo.reference ILIKE ${like} OR lo.name ILIKE ${like} OR lo.locality ILIKE ${like} OR lo.district ILIKE ${like} OR lo."archivaId" ILIKE ${like} OR lo."titleNumber" ILIKE ${like} OR lo."acdNumber" ILIKE ${like} OR lo."landCertificate" ILIKE ${like} OR lo."cadastralRef" ILIKE ${like})`);
    }
    if (q.bbox) conditions.push(Prisma.sql`lo.geom IS NOT NULL AND ST_Intersects(lo.geom, ST_MakeEnvelope(${q.bbox[0]}, ${q.bbox[1]}, ${q.bbox[2]}, ${q.bbox[3]}, 4326))`);
    const where = Prisma.join(conditions, ' AND ');
    const { skip, take } = skipTake(q);
    const rows = await this.prisma.$queryRaw<SearchRow[]>`
      SELECT lo.id, lo."archivaId", lo.reference, lo.type::text AS type, lo.nature::text AS nature, lo."titleNumber", lo."acdNumber", lo."landCertificate", lo.name, lo.locality, lo.district, lo.department, lo.region,
             lo."declaredAreaSqm"::float8 AS "declaredAreaSqm", lo."computedAreaSqm"::float8 AS "computedAreaSqm",
             lo."centroidLat"::float8 AS "centroidLat", lo."centroidLng"::float8 AS "centroidLng", lo."currentVersion", lo."archivedAt",
             ST_AsGeoJSON(lo.geom, 7)::json AS geojson,
             (SELECT json_agg(json_build_object('id', d.id, 'reference', d.reference, 'title', d.title, 'status', d.status, 'role', dl.role))
                FROM dossier_land_objects dl JOIN dossiers d ON d.id = dl."dossierId" WHERE dl."landObjectId" = lo.id) AS dossiers
      FROM land_objects lo
      WHERE ${where}
      ORDER BY lo.reference ASC
      LIMIT ${take} OFFSET ${skip}`;
    const [{ count }] = await this.prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) AS count FROM land_objects lo WHERE ${where}`;
    return paged(rows.map((r) => ({ ...r, dossiers: r.dossiers ?? [] })), Number(count), q);
  }

  // --- Carte des dossiers (E13) ------------------------------------------------------------

  async mapDossiers(user: AuthUser, f: { bbox?: Bbox | null; status?: string; branchId?: string; serviceTypeId?: string; q?: string }) {
    const scope = await this.scope.forUser(user);
    const dossiers = await this.prisma.dossier.findMany({
      where: {
        AND: [
          this.scope.dossierWhere(scope, user),
          f.status ? { status: f.status as never } : {},
          f.branchId ? { branchId: f.branchId } : {},
          f.serviceTypeId ? { serviceTypeId: f.serviceTypeId } : {},
          f.q ? { OR: [{ reference: { contains: f.q.toUpperCase() } }, { title: { contains: f.q, mode: 'insensitive' } }, { landReference: { contains: f.q, mode: 'insensitive' } }, { locality: { contains: f.q, mode: 'insensitive' } }] } : {},
        ],
      },
      select: { id: true, reference: true, title: true, status: true, priority: true, urgent: true, latitude: true, longitude: true, locality: true, landReference: true, serviceType: { select: { name: true } }, branch: { select: { code: true } }, owner: { select: { firstName: true, lastName: true } } },
      take: 5000,
    });
    if (!dossiers.length) return toFeatureCollection([]);
    const ids = dossiers.map((d) => d.id);
    const bboxSql = f.bbox ? Prisma.sql`AND ST_Intersects(lo.geom, ST_MakeEnvelope(${f.bbox[0]}, ${f.bbox[1]}, ${f.bbox[2]}, ${f.bbox[3]}, 4326))` : Prisma.empty;
    const shapes = await this.prisma.$queryRaw<{ dossierId: string; landObjectId: string; reference: string; type: string; role: string; areaSqm: number | null; geojson: unknown }[]>`
      SELECT dl."dossierId", lo.id AS "landObjectId", lo.reference, lo.type::text AS type, dl.role::text AS role, lo."computedAreaSqm"::float8 AS "areaSqm", ST_AsGeoJSON(lo.geom, 7)::json AS geojson
      FROM dossier_land_objects dl JOIN land_objects lo ON lo.id = dl."landObjectId"
      WHERE dl."dossierId" = ANY(${ids}::uuid[]) AND lo."archivedAt" IS NULL AND lo.geom IS NOT NULL ${bboxSql}`;
    const byDossier = new Map(dossiers.map((d) => [d.id, d]));
    const features: GeoJSONFeature[] = shapes.map((s) => {
      const d = byDossier.get(s.dossierId)!;
      return toFeature(s.geojson, { kind: 'landObject', ...this.dossierProps(d), landObjectId: s.landObjectId, landReference: s.reference, landType: s.type, role: s.role, areaSqm: s.areaSqm }, `lo:${s.landObjectId}:${s.dossierId}`);
    });
    const withShape = new Set(shapes.map((s) => s.dossierId));
    for (const d of dossiers) {
      if (withShape.has(d.id) || d.latitude === null || d.longitude === null) continue;
      const lat = Number(d.latitude);
      const lng = Number(d.longitude);
      if (f.bbox && (lng < f.bbox[0] || lng > f.bbox[2] || lat < f.bbox[1] || lat > f.bbox[3])) continue;
      features.push(toFeature({ type: 'Point', coordinates: [lng, lat] }, { kind: 'dossier', ...this.dossierProps(d) }, `d:${d.id}`));
    }
    return toFeatureCollection(features);
  }

  async exportDossier(user: AuthUser, dossierId: string) {
    const links = await this.listForDossier(user, dossierId);
    const dossier = await this.prisma.dossier.findUniqueOrThrow({ where: { id: dossierId }, select: { reference: true, title: true } });
    return toFeatureCollection(links.filter((l) => l.landObject.geometry).map((l) => toFeature(l.landObject.geometry, { dossier: dossier.reference, title: dossier.title, role: l.role, reference: l.landObject.reference, type: l.landObject.type, name: l.landObject.name, locality: l.landObject.locality, declaredAreaSqm: l.landObject.declaredAreaSqm, computedAreaSqm: l.landObject.computedAreaSqm, version: l.landObject.currentVersion }, l.landObject.id)));
  }

  async exportObject(user: AuthUser, id: string) {
    const obj = await this.get(user, id);
    return toFeatureCollection(obj.versions.filter((v) => v.geojson).map((v) => toFeature(v.geojson, { reference: obj.reference, type: obj.type, name: obj.name, version: v.version, current: v.version === obj.currentVersion, areaSqm: v.areaSqm, source: v.source, createdAt: v.createdAt }, `${obj.id}:v${v.version}`)));
  }

  /** Import GeoJSON rattaché à un dossier : une entité → un objet foncier lié (CDC §16). */
  async importForDossier(user: AuthUser, dossierId: string, payload: unknown, source?: string | null) {
    await this.scope.assertDossierAccess(user, dossierId);
    const max = await this.settings.getNumber('sig.import_max_features');
    const { features, errors } = normalizeFeatureCollection(payload);
    if (!features.length) throw new BadRequestException({ error: 'NO_FEATURES', message: 'Aucune entité géographique exploitable', errors });
    if (features.length > max) throw new BadRequestException({ error: 'TOO_MANY_FEATURES', message: `Import limité à ${max} entités` });
    const created: { id: string; reference: string; areaSqm: number | null }[] = [];
    for (const [i, feat] of features.entries()) {
      const reference = featureReference(feat.properties, i);
      try {
        const obj = await this.create(user, { reference, name: typeof feat.properties.name === 'string' ? feat.properties.name : null, locality: typeof feat.properties.locality === 'string' ? feat.properties.locality : null, geometry: feat.geometry, source: source ?? 'Import GeoJSON', dossierId, role: 'PRINCIPAL' });
        created.push({ id: obj.id, reference: obj.reference, areaSqm: obj.computedAreaSqm });
      } catch (e) {
        errors.push(`${reference} : ${(e as { message?: string }).message ?? 'erreur'}`);
      }
    }
    await this.events.appendNow({ eventType: EventTypes.LAND_OBJECT_IMPORTED, entityType: 'DOSSIER', entityId: dossierId, dossierId, newState: { imported: created.length, errors: errors.length, references: created.map((c) => c.reference) } });
    return { created, errors };
  }

  // --- Internes ------------------------------------------------------------------------------

  private async nextArchivaId(tx: Tx): Promise<string> {
    const [row] = await tx.$queryRaw<{ lastValue: number }[]>`
      INSERT INTO reference_sequences ("key", "lastValue") VALUES ('PARCEL', 1)
      ON CONFLICT ("key") DO UPDATE SET "lastValue" = reference_sequences."lastValue" + 1
      RETURNING "lastValue"`;
    return parcelArchivaId(new Date().getUTCFullYear(), row.lastValue);
  }

  private dossierProps(d: { id: string; reference: string; title: string; status: string; priority: string; urgent: boolean; locality: string | null; landReference: string | null; serviceType: { name: string }; branch: { code: string }; owner: { firstName: string; lastName: string } }) {
    return { dossierId: d.id, reference: d.reference, title: d.title, status: d.status, priority: d.priority, urgent: d.urgent, locality: d.locality, landReference: d.landReference, serviceType: d.serviceType.name, branch: d.branch.code, owner: `${d.owner.firstName} ${d.owner.lastName}` };
  }

  /** Validation et mesures PostGIS d'une géométrie GeoJSON (WGS 84). */
  private async inspect(db: Tx | PrismaService, geometry: GeoJSONGeometry): Promise<Inspection> {
    let row: { valid: boolean; reason: string; gtype: string; area: number; perimeter: number; lat: number; lng: number; geojson: unknown } | undefined;
    try {
      [row] = await db.$queryRaw<NonNullable<typeof row>[]>`
        SELECT ST_IsValid(g) AS valid, ST_IsValidReason(g) AS reason, ST_GeometryType(g) AS gtype,
               ST_Area(g::geography)::float8 AS area, ST_Perimeter(g::geography)::float8 AS perimeter,
               ST_Y(ST_Centroid(g))::float8 AS lat, ST_X(ST_Centroid(g))::float8 AS lng, ST_AsGeoJSON(g, 7)::json AS geojson
        FROM (SELECT ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(geometry)}), 4326) AS g) t`;
    } catch (e) {
      throw new BadRequestException({ error: 'INVALID_GEOMETRY', message: `GeoJSON invalide : ${String((e as Error).message).split('\n')[0].slice(0, 200)}` });
    }
    if (!row) throw new BadRequestException({ error: 'INVALID_GEOMETRY', message: 'Géométrie illisible' });
    if (!row.valid) throw new BadRequestException({ error: 'INVALID_GEOMETRY', message: `Géométrie invalide : ${row.reason}` });
    if (!Number.isFinite(row.lat) || Math.abs(row.lat) > 90 || Math.abs(row.lng) > 180) throw new BadRequestException({ error: 'INVALID_GEOMETRY', message: 'Coordonnées hors WGS 84 (attendu : longitude, latitude en degrés)' });
    return { geojson: row.geojson, geometryType: row.gtype.replace(/^ST_/, ''), areaSqm: Math.round(row.area * 100) / 100, perimeterM: Math.round(row.perimeter * 100) / 100, lat: row.lat, lng: row.lng };
  }

  private async addVersionInTx(tx: Tx, user: AuthUser, id: string, geometry: GeoJSONGeometry, ins: Inspection, source: string | null, comment: string | null, dossierId: string | null): Promise<void> {
    const obj = await tx.landObject.findUniqueOrThrow({ where: { id }, select: { currentVersion: true, computedAreaSqm: true, reference: true } });
    const version = obj.currentVersion + 1;
    const row = await tx.landGeometryVersion.create({ data: { landObjectId: id, version, geojson: ins.geojson as Prisma.InputJsonValue, geometryType: ins.geometryType, areaSqm: ins.areaSqm, perimeterM: ins.perimeterM, source, comment, createdById: user.id } });
    const json = JSON.stringify(geometry);
    await tx.$executeRaw`UPDATE land_geometry_versions SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326) WHERE id = ${row.id}::uuid`;
    await tx.$executeRaw`UPDATE land_objects SET geom = ST_SetSRID(ST_GeomFromGeoJSON(${json}), 4326), "computedAreaSqm" = ${ins.areaSqm}, "perimeterM" = ${ins.perimeterM}, "centroidLat" = ${ins.lat}, "centroidLng" = ${ins.lng}, "currentVersion" = ${version}, "updatedAt" = now() WHERE id = ${id}::uuid`;
    await this.events.append(tx, { eventType: EventTypes.LAND_GEOMETRY_VERSION_ADDED, entityType: 'LAND_OBJECT', entityId: id, dossierId, oldState: { version: obj.currentVersion, areaSqm: num(obj.computedAreaSqm) }, newState: { version, geometryType: ins.geometryType, areaSqm: ins.areaSqm, perimeterM: ins.perimeterM, centroid: { lat: ins.lat, lng: ins.lng }, source, reference: obj.reference }, reason: comment });
    // Les dossiers liés sans coordonnées héritent du centroïde.
    await tx.dossier.updateMany({ where: { landObjects: { some: { landObjectId: id } }, latitude: null }, data: { latitude: ins.lat, longitude: ins.lng } });
  }

  private async linkInTx(tx: Tx, user: AuthUser, dossierId: string, landObjectId: string, role: LandObjectRole): Promise<void> {
    const existing = await tx.dossierLandObject.findUnique({ where: { dossierId_landObjectId: { dossierId, landObjectId } } });
    if (existing) {
      if (existing.role !== role) await tx.dossierLandObject.update({ where: { dossierId_landObjectId: { dossierId, landObjectId } }, data: { role } });
      return;
    }
    await tx.dossierLandObject.create({ data: { dossierId, landObjectId, role, linkedById: user.id } });
    const obj = await tx.landObject.findUniqueOrThrow({ where: { id: landObjectId }, select: { reference: true, centroidLat: true, centroidLng: true } });
    await tx.dossier.update({ where: { id: dossierId }, data: { lastActivityAt: new Date() } });
    if (obj.centroidLat !== null) await tx.dossier.updateMany({ where: { id: dossierId, latitude: null }, data: { latitude: obj.centroidLat, longitude: obj.centroidLng } });
    await this.events.append(tx, { eventType: EventTypes.LAND_OBJECT_LINKED, entityType: 'LAND_OBJECT', entityId: landObjectId, dossierId, newState: { reference: obj.reference, role } });
  }

  /** Visible si aucun dossier n'y est lié (référentiel en construction) ou si l'un des dossiers liés l'est. */
  async assertObjectAccess(user: AuthUser, id: string) {
    const obj = await this.prisma.landObject.findUnique({ where: { id }, include: { dossiers: { select: { dossierId: true } } } });
    if (!obj) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Objet foncier introuvable' });
    const scope = await this.scope.forUser(user);
    if (scope.global || obj.dossiers.length === 0) return obj;
    const visible = await this.prisma.dossier.count({ where: { AND: [{ id: { in: obj.dossiers.map((d) => d.dossierId) } }, this.scope.dossierWhere(scope, user)] } });
    if (!visible) throw new NotFoundException({ error: 'NOT_FOUND', message: 'Objet foncier introuvable' });
    return obj;
  }

  private async visibilitySql(user: AuthUser): Promise<Prisma.Sql> {
    const scope = await this.scope.forUser(user);
    if (scope.global) return Prisma.sql`TRUE`;
    const visible = await this.prisma.dossier.findMany({ where: this.scope.dossierWhere(scope, user), select: { id: true }, take: 5000 });
    const ids = visible.map((d) => d.id);
    return Prisma.sql`(NOT EXISTS (SELECT 1 FROM dossier_land_objects x WHERE x."landObjectId" = lo.id) OR EXISTS (SELECT 1 FROM dossier_land_objects x WHERE x."landObjectId" = lo.id AND x."dossierId" = ANY(${ids}::uuid[])))`;
  }

  private serialize<T extends Prisma.LandObjectGetPayload<{ include: typeof objectInclude }>>(obj: T) {
    const current = obj.versions.find((v) => v.version === obj.currentVersion) ?? obj.versions[0] ?? null;
    return {
      ...obj,
      declaredAreaSqm: num(obj.declaredAreaSqm),
      computedAreaSqm: num(obj.computedAreaSqm),
      perimeterM: num(obj.perimeterM),
      centroidLat: num(obj.centroidLat),
      centroidLng: num(obj.centroidLng),
      geometry: current?.geojson ?? null,
      // Les colonnes PostGIS (Unsupported) ne sont jamais renvoyées par Prisma : la géométrie circule en GeoJSON.
      versions: obj.versions.map((v) => ({ ...v, areaSqm: num(v.areaSqm), perimeterM: num(v.perimeterM) })),
    };
  }
}

interface SearchRow {
  id: string;
  archivaId: string | null;
  reference: string;
  nature: string | null;
  titleNumber: string | null;
  acdNumber: string | null;
  landCertificate: string | null;
  type: string;
  name: string | null;
  locality: string | null;
  district: string | null;
  department: string | null;
  region: string | null;
  declaredAreaSqm: number | null;
  computedAreaSqm: number | null;
  centroidLat: number | null;
  centroidLng: number | null;
  currentVersion: number;
  archivedAt: Date | null;
  geojson: unknown;
  dossiers: { id: string; reference: string; title: string; status: string; role: string }[] | null;
}
