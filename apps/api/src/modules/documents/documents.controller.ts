import { Body, Controller, Get, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import { optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { DocumentsService, UploadedFile as Upload } from './documents.service';

const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);
const classCode = z.string().trim().regex(/^[A-Za-z0-9_-]{2,30}$/);

const createSchema = z.object({
  title: requiredText.max(200),
  classCode,
  description: optionalText,
  confidential: bool.optional(),
  stepId: uuid.optional().nullable().or(z.literal('').transform(() => null)),
  landObjectId: uuid.optional().nullable().or(z.literal('').transform(() => null)),
  correctionOfObservationId: uuid.optional().nullable().or(z.literal('').transform(() => null)),
  comment: optionalText,
  /** Photo de terrain : position GNSS et date de prise de vue fournies par l'application mobile. */
  captureLat: z.coerce.number().min(-90).max(90).optional(),
  captureLng: z.coerce.number().min(-180).max(180).optional(),
  captureAccuracyM: z.coerce.number().min(0).max(100_000).optional(),
  capturedAt: z.coerce.date().optional(),
});
const versionSchema = z.object({ comment: optionalText, correctionOfObservationId: uuid.optional().nullable().or(z.literal('').transform(() => null)) });
const updateSchema = z.object({ title: requiredText.max(200).optional(), description: optionalText, classCode: classCode.optional(), confidential: z.boolean().optional(), landObjectId: uuid.nullable().optional() });
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const validateSchema = z.object({ comment: optionalText });
const listSchema = z.object({ includeDeleted: z.enum(['true', 'false']).transform((v) => v === 'true').optional(), classCode: classCode.optional(), stepId: uuid.optional() });
const classSchema = z.object({ code: classCode, name: requiredText.max(120), description: optionalText, retentionYears: z.number().int().positive().nullable().optional(), confidentialByDefault: z.boolean().default(false) });
const classPatchSchema = classSchema.omit({ code: true }).partial().extend({ active: z.boolean().optional() });

/** Limite dure du transport ; la limite métier (paramètre) est vérifiée par le service. */
const upload = () => FileInterceptor('file', { limits: { fileSize: 200 * 1024 * 1024, files: 1 } });

@Controller()
export class DocumentsController {
  constructor(private readonly documents: DocumentsService) {}

  // --- Classes documentaires ---
  @Get('document-classes')
  @RequirePermission('document.read')
  listClasses(@Query('includeInactive') includeInactive?: string) {
    return this.documents.listClasses(includeInactive === 'true');
  }

  @Post('document-classes')
  @RequirePermission('referential.manage')
  createClass(@Body(new ZodPipe(classSchema)) body: z.infer<typeof classSchema>) {
    return this.documents.createClass(body);
  }

  @Patch('document-classes/:id')
  @RequirePermission('referential.manage')
  updateClass(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(classPatchSchema)) body: z.infer<typeof classPatchSchema>) {
    return this.documents.updateClass(id, body);
  }

  // --- Documents d'un dossier ---
  @Get('dossiers/:dossierId/documents')
  @RequirePermission('document.read')
  list(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.documents.list(user, dossierId, q);
  }

  @Post('dossiers/:dossierId/documents')
  @RequirePermission('document.upload')
  @UseInterceptors(upload())
  create(@CurrentUser() user: AuthUser, @Param('dossierId', ParseUUIDPipe) dossierId: string, @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>, @UploadedFile() file: Upload) {
    const { captureLat, captureLng, captureAccuracyM, capturedAt, ...input } = body;
    const capture = captureLat !== undefined && captureLng !== undefined ? { lat: captureLat, lng: captureLng, accuracyM: captureAccuracyM ?? null, capturedAt: capturedAt ?? null } : null;
    return this.documents.create(user, dossierId, { ...input, capture }, file);
  }

  @Get('documents/:id')
  @RequirePermission('document.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.documents.get(user, id);
  }

  @Patch('documents/:id')
  @RequirePermission('document.upload')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    return this.documents.update(user, id, body);
  }

  @Post('documents/:id/versions')
  @RequirePermission('document.upload')
  @UseInterceptors(upload())
  addVersion(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(versionSchema)) body: z.infer<typeof versionSchema>, @UploadedFile() file: Upload) {
    return this.documents.addVersion(user, id, body, file);
  }

  @Get('documents/:id/versions/:version/download')
  @RequirePermission('document.download')
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('version', ParseIntPipe) version: number) {
    const f = await this.documents.download(user, id, version);
    return new StreamableFile(f.stream, {
      type: f.mimeType,
      length: f.size,
      disposition: `attachment; filename="${f.fileName.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(f.fileName)}`,
    });
  }

  @Post('documents/:id/versions/:version/validate')
  @RequirePermission('document.validate')
  validate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('version', ParseIntPipe) version: number, @Body(new ZodPipe(validateSchema)) body: z.infer<typeof validateSchema>) {
    return this.documents.validateVersion(user, id, version, body.comment);
  }

  @Post('documents/:id/delete')
  @RequirePermission('document.delete')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.documents.remove(user, id, body.reason);
  }
}
