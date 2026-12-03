import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query, StreamableFile, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MailAttachmentKind, MailChannel, MailDirection, MailStatus, PhysicalFileStatus } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { UploadedFile as Upload } from '../documents/documents.service';
import { MailService } from './mail.service';
import { OriginalsService } from './originals.service';

const place = z.string().trim().max(120).nullable().optional();
const locationSchema = z.object({ room: place, cabinet: place, shelf: place, box: place });
const fileSchema = locationSchema.extend({ label: requiredText.max(200), notes: optionalText });
const filePatch = fileSchema.partial();
const lendSchema = z.object({ borrowerId: uuid.nullable().optional(), borrowerName: z.string().trim().min(1).max(200).nullable().optional(), purpose: optionalText, dueAt: isoDate.nullable().optional() });
const flag = z.enum(['true', 'false']).transform((v) => v === 'true').optional();
const originalsQuery = pagination.extend({ q: z.string().trim().max(120).optional(), status: z.nativeEnum(PhysicalFileStatus).optional(), overdue: flag, dossierId: uuid.optional() });

const ref = z.string().trim().max(120).nullable().optional();
const mailSchema = z.object({
  direction: z.nativeEnum(MailDirection),
  date: isoDate.nullable().optional(),
  correspondent: requiredText.max(200),
  correspondentOrg: z.string().trim().max(200).nullable().optional(),
  subject: requiredText.max(2000),
  channel: z.nativeEnum(MailChannel).optional(),
  externalRef: ref,
  dossierId: uuid.nullable().optional(),
  assigneeId: uuid.nullable().optional(),
  responseRequired: z.boolean().optional(),
  responseDueAt: isoDate.nullable().optional(),
  replyToId: uuid.nullable().optional(),
  transmittalId: uuid.nullable().optional(),
  proofRef: ref,
  proofAt: isoDate.nullable().optional(),
  notes: optionalText,
  confidential: z.boolean().optional(),
  sent: z.boolean().optional(),
});
const mailPatch = mailSchema.omit({ direction: true, sent: true }).partial();
const mailQuery = pagination.extend({
  direction: z.nativeEnum(MailDirection).optional(),
  status: z.nativeEnum(MailStatus).optional(),
  q: z.string().trim().max(120).optional(),
  dossierId: uuid.optional(),
  mine: flag,
  overdue: flag,
  from: isoDate.optional(),
  to: isoDate.optional(),
});
const statusSchema = z.object({ status: z.nativeEnum(MailStatus), comment: optionalText });
const attachSchema = z.object({ kind: z.nativeEnum(MailAttachmentKind).default('SCAN') });
const upload = () => FileInterceptor('file', { limits: { fileSize: 200 * 1024 * 1024, files: 1 } });
const disposition = (name: string) => `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, "'")}"; filename*=UTF-8''${encodeURIComponent(name)}`;

/** Originaux papier (CDC ARCHIVA v2.2 §9.5) et registre du courrier (§15.3). */
@Controller()
export class RegistryController {
  constructor(
    private readonly originals: OriginalsService,
    private readonly mail: MailService,
  ) {}

  // --- Originaux papier ---
  @Get('originals') @RequirePermission('original.read')
  listOriginals(@CurrentUser() user: AuthUser, @Query(new ZodPipe(originalsQuery)) q: z.infer<typeof originalsQuery>) { return this.originals.list(user, q); }

  @Get('originals/mine') @RequirePermission('original.read')
  mine(@CurrentUser() user: AuthUser) { return this.originals.mine(user); }

  /** Lecture du QR code de la chemise (EF-PH-03). */
  @Get('originals/scan/:code') @RequirePermission('original.read')
  scan(@CurrentUser() user: AuthUser, @Param('code') code: string) { return this.originals.byCode(user, code); }

  @Get('dossiers/:id/originals') @RequirePermission('original.read')
  forDossier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.originals.forDossier(user, id); }

  @Post('dossiers/:id/originals') @RequirePermission('original.manage')
  createOriginal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(fileSchema)) body: z.infer<typeof fileSchema>) { return this.originals.create(user, id, body); }

  @Get('originals/:id') @RequirePermission('original.read')
  getOriginal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.originals.get(user, id); }

  @Patch('originals/:id') @RequirePermission('original.manage')
  updateOriginal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(filePatch)) body: z.infer<typeof filePatch>) { return this.originals.update(user, id, body); }

  /** Sortie : pour soi (lecture du QR) ou, avec `original.manage`, pour un collègue ou un tiers. */
  @Post('originals/:id/lend') @RequirePermission('original.read')
  lend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(lendSchema)) body: z.infer<typeof lendSchema>) { return this.originals.lend(user, id, body); }

  @Post('originals/:id/return') @RequirePermission('original.read')
  giveBack(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(locationSchema)) body: z.infer<typeof locationSchema>) { return this.originals.giveBack(user, id, body); }

  @Post('originals/:id/lost') @RequirePermission('original.manage')
  lost(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(z.object({ reason: requiredText.max(1000) }))) body: { reason: string }) { return this.originals.markLost(user, id, body.reason); }

  @Post('originals/:id/found') @RequirePermission('original.manage')
  found(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(locationSchema)) body: z.infer<typeof locationSchema>) { return this.originals.markFound(user, id, body); }

  @Post('admin/originals/reminders') @RequirePermission('user.manage')
  runLoanReminders(@Body(new ZodPipe(z.object({ at: isoDate.optional() }))) body: { at?: Date }) { return this.originals.remindDue(body.at ?? new Date()); }

  // --- Courrier ---
  @Get('mail') @RequirePermission('mail.read')
  listMail(@CurrentUser() user: AuthUser, @Query(new ZodPipe(mailQuery)) q: z.infer<typeof mailQuery>) { return this.mail.list(user, q); }

  @Get('mail/summary') @RequirePermission('mail.read')
  mailSummary(@CurrentUser() user: AuthUser) { return this.mail.summary(user); }

  @Post('mail') @RequirePermission('mail.manage')
  createMail(@CurrentUser() user: AuthUser, @Body(new ZodPipe(mailSchema)) body: z.infer<typeof mailSchema>) { return this.mail.create(user, body); }

  @Get('mail/:id') @RequirePermission('mail.read')
  getMail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.mail.get(user, id); }

  @Patch('mail/:id') @RequirePermission('mail.manage')
  updateMail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(mailPatch)) body: z.infer<typeof mailPatch>) { return this.mail.update(user, id, body); }

  /** Avancement par le gestionnaire du courrier ou par l'agent imputé. */
  @Post('mail/:id/status') @RequirePermission('mail.read')
  moveMail(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(statusSchema)) body: z.infer<typeof statusSchema>) { return this.mail.move(user, id, body.status, body.comment); }

  @Post('mail/:id/attachments') @RequirePermission('mail.read')
  @UseInterceptors(upload())
  attach(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(attachSchema)) body: z.infer<typeof attachSchema>, @UploadedFile() file: Upload) { return this.mail.attach(user, id, body.kind, file); }

  @Get('mail/:id/attachments/:attachmentId/download') @RequirePermission('mail.read')
  async download(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('attachmentId', ParseUUIDPipe) attachmentId: string) {
    const f = await this.mail.download(user, id, attachmentId);
    return new StreamableFile(f.stream, { type: f.mimeType, length: f.size, disposition: disposition(f.fileName) });
  }

  @Post('admin/mail/reminders') @RequirePermission('user.manage')
  runMailReminders(@Body(new ZodPipe(z.object({ at: isoDate.optional() }))) body: { at?: Date }) { return this.mail.remindDue(body.at ?? new Date()); }
}
