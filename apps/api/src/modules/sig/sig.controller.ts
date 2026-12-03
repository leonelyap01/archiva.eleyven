import { BadRequestException, Body, Controller, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DossierStatus, LandObjectRole, LandObjectType, MapLayerType, ParcelNature } from '@prisma/client';
import { z } from 'zod';
import { money, optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { GEOMETRY_TYPES, parseBbox } from './geo-rules';
import { SigService } from './sig.service';

const geometrySchema = z.object({ type: z.enum(GEOMETRY_TYPES), coordinates: z.unknown() }).passthrough();
const bbox = z.string().optional().transform((v, ctx) => { if (!v) return null; const b = parseBbox(v); if (!b) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'bbox attendu : minLon,minLat,maxLon,maxLat' }); return b; });

const layerSchema = z.object({ code: z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/), name: requiredText.max(120), type: z.nativeEnum(MapLayerType).default('XYZ'), url: z.string().url().max(500), attribution: optionalText, isBaseLayer: z.boolean().default(true), opacity: z.coerce.number().min(0).max(1).default(1), position: z.number().int().min(0).default(0), minZoom: z.number().int().min(0).max(24).nullable().optional(), maxZoom: z.number().int().min(0).max(24).nullable().optional() });
const objectSchema = z.object({
  reference: requiredText.max(80),
  type: z.nativeEnum(LandObjectType).nullable().optional(),
  name: optionalText,
  region: optionalText,
  department: optionalText,
  district: optionalText,
  locality: optionalText,
  declaredAreaSqm: money.nullable().optional(),
  notes: optionalText,
  titleNumber: z.string().trim().max(60).nullable().optional(),
  acdNumber: z.string().trim().max(60).nullable().optional(),
  landCertificate: z.string().trim().max(60).nullable().optional(),
  allocationLetter: z.string().trim().max(80).nullable().optional(),
  blockNumber: z.string().trim().max(30).nullable().optional(),
  lotNumber: z.string().trim().max(30).nullable().optional(),
  cadastralRef: z.string().trim().max(80).nullable().optional(),
  nature: z.nativeEnum(ParcelNature).nullable().optional(),
  legalStatus: optionalText,
  sourceCrs: z.string().trim().regex(/^[A-Za-z]+:[0-9A-Za-z_.-]+$/, 'Format attendu : EPSG:32630').max(30).nullable().optional(),
  parentId: uuid.nullable().optional(),
  geometry: geometrySchema.nullable().optional(),
  source: optionalText,
  dossierId: uuid.nullable().optional(),
  role: z.nativeEnum(LandObjectRole).nullable().optional(),
});
const patchSchema = objectSchema.omit({ geometry: true, source: true, dossierId: true, role: true }).partial();
const versionSchema = z.object({ geometry: geometrySchema, source: optionalText, comment: optionalText });
const linkSchema = z.object({ landObjectId: uuid, role: z.nativeEnum(LandObjectRole).default('PRINCIPAL') });
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const searchSchema = pagination.extend({ q: z.string().trim().max(120).optional(), bbox, type: z.nativeEnum(LandObjectType).optional(), includeArchived: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
const mapSchema = z.object({ bbox, status: z.nativeEnum(DossierStatus).optional(), branchId: uuid.optional(), serviceTypeId: uuid.optional(), q: z.string().trim().max(120).optional() });
const importSchema = z.object({ geojson: z.unknown().optional(), source: optionalText });

@Controller()
export class SigController {
  constructor(private readonly sig: SigService) {}

  // --- Configuration & couches ---
  @Get('map/config') @RequirePermission('sig.read')
  config() { return this.sig.config(); }

  @Get('map-layers') @RequirePermission('sig.read')
  listLayers(@Query('includeInactive') includeInactive?: string) { return this.sig.listLayers(includeInactive === 'true'); }

  @Post('map-layers') @RequirePermission('referential.manage')
  createLayer(@Body(new ZodPipe(layerSchema)) body: z.infer<typeof layerSchema>) { return this.sig.createLayer(body); }

  @Patch('map-layers/:id') @RequirePermission('referential.manage')
  updateLayer(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(layerSchema.omit({ code: true }).partial().extend({ active: z.boolean().optional() }))) body: Partial<z.infer<typeof layerSchema>> & { active?: boolean }) { return this.sig.updateLayer(id, body); }

  // --- Carte des dossiers (E13) ---
  @Get('map/dossiers') @RequirePermission('sig.read')
  mapDossiers(@CurrentUser() user: AuthUser, @Query(new ZodPipe(mapSchema)) q: z.infer<typeof mapSchema>) { return this.sig.mapDossiers(user, q); }

  @Get('map/export.geojson') @RequirePermission('sig.read')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="dossiers-archiva.geojson"')
  exportMap(@CurrentUser() user: AuthUser, @Query(new ZodPipe(mapSchema)) q: z.infer<typeof mapSchema>) { return this.sig.mapDossiers(user, q); }

  // --- Objets fonciers ---
  @Get('land-objects') @RequirePermission('sig.read')
  search(@CurrentUser() user: AuthUser, @Query(new ZodPipe(searchSchema)) q: z.infer<typeof searchSchema>) { return this.sig.search(user, q); }

  @Post('land-objects') @RequirePermission('sig.edit')
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(objectSchema)) body: z.infer<typeof objectSchema>) { return this.sig.create(user, body as never); }

  @Get('land-objects/:id') @RequirePermission('sig.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.sig.get(user, id); }

  /** Alertes de cohérence de la fiche parcelle (EF-FO-03). */
  @Get('land-objects/:id/alerts') @RequirePermission('sig.read')
  alerts(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.sig.get(user, id).then((o) => o.alerts); }

  /** Chronologie de la parcelle, toutes procédures confondues dans la limite des droits (EF-FO-02). */
  @Get('land-objects/:id/timeline') @RequirePermission('sig.read')
  timeline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.sig.timeline(user, id); }

  @Patch('land-objects/:id') @RequirePermission('sig.edit')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(patchSchema)) body: z.infer<typeof patchSchema>) { return this.sig.update(user, id, body); }

  @Post('land-objects/:id/versions') @RequirePermission('sig.edit')
  addVersion(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(versionSchema)) body: z.infer<typeof versionSchema>) { return this.sig.addVersion(user, id, body as never); }

  @Post('land-objects/:id/archive') @RequirePermission('sig.edit')
  archive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.sig.archive(user, id, body.reason); }

  @Get('land-objects/:id/export.geojson') @RequirePermission('sig.read')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="objet-foncier.geojson"')
  exportObject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.sig.exportObject(user, id); }

  // --- Liens dossier ↔ objets ---
  @Get('dossiers/:dossierId/land-objects') @RequirePermission('sig.read')
  listForDossier(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string) { return this.sig.listForDossier(user, dossierId); }

  @Post('dossiers/:dossierId/land-objects/link') @RequirePermission('sig.edit')
  link(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(linkSchema)) body: z.infer<typeof linkSchema>) { return this.sig.link(user, dossierId, body.landObjectId, body.role); }

  @Post('dossiers/:dossierId/land-objects/:landObjectId/unlink') @RequirePermission('sig.edit')
  unlink(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Param('landObjectId', ParseUUIDPipe) landObjectId: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.sig.unlink(user, dossierId, landObjectId, body.reason); }

  @Get('dossiers/:dossierId/land-objects/export.geojson') @RequirePermission('sig.read')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="dossier.geojson"')
  exportDossier(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string) { return this.sig.exportDossier(user, dossierId); }

  /** Import GeoJSON : fichier multipart « file » ou corps JSON { geojson }. */
  @Post('dossiers/:dossierId/land-objects/import') @RequirePermission('sig.edit')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 20 * 1024 * 1024, files: 1 } }))
  importGeoJson(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(importSchema)) body: z.infer<typeof importSchema>, @UploadedFile() file?: { buffer: Buffer; originalname: string }) {
    let payload: unknown = body.geojson;
    if (file?.buffer?.length) {
      try {
        payload = JSON.parse(file.buffer.toString('utf8'));
      } catch {
        throw new BadRequestException({ error: 'INVALID_FILE', message: 'Le fichier n’est pas un JSON valide' });
      }
    }
    if (payload === undefined) throw new BadRequestException({ error: 'NO_PAYLOAD', message: 'Fournir un fichier GeoJSON (champ « file ») ou un corps { geojson }' });
    return this.sig.importForDossier(user, dossierId, payload, body.source ?? (file ? `Import ${file.originalname}` : null));
  }
}
