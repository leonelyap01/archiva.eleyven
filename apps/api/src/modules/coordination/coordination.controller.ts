import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { MilestoneStatus, TransmittalChannel } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { MilestonesService } from './milestones.service';
import { TransmittalsService } from './transmittals.service';

const ref = z.string().trim().max(120).nullable().optional();
const milestoneSchema = z.object({
  code: z.string().trim().max(20).nullable().optional(),
  object: z.string().trim().max(300).nullable().optional(),
  organization: z.string().trim().max(300).nullable().optional(),
  service: z.string().trim().max(300).nullable().optional(),
  landObjectId: uuid.nullable().optional(),
  blocking: z.boolean().optional(),
  legalDelayDays: z.number().int().min(1).max(3650).nullable().optional(),
  externalRef: ref,
  notes: optionalText,
  deposited: z.boolean().optional(),
  depositedAt: isoDate.nullable().optional(),
  depositedVersionIds: z.array(uuid).max(50).optional(),
});
const milestonePatch = milestoneSchema.pick({ service: true, externalRef: true, legalDelayDays: true, notes: true, blocking: true, landObjectId: true, organization: true, object: true }).partial();
const moveSchema = z.object({
  status: z.nativeEnum(MilestoneStatus),
  comment: optionalText,
  externalRef: ref,
  depositedAt: isoDate.nullable().optional(),
  depositedVersionIds: z.array(uuid).max(50).optional(),
  decision: optionalText,
  decisionRef: ref,
  decisionAt: isoDate.nullable().optional(),
  decisionVersionId: uuid.nullable().optional(),
});
const itemSchema = z.object({ documentVersionId: uuid, label: z.string().trim().max(200).nullable().optional() });
const transmittalSchema = z.object({
  kind: z.string().trim().regex(/^[A-Za-z_]{2,30}$/).default('AUTRE'),
  subject: requiredText.max(300),
  recipientName: requiredText.max(200),
  recipientOrg: z.string().trim().max(200).nullable().optional(),
  recipientEmail: z.string().trim().email().max(200).nullable().optional(),
  recipientUserId: uuid.nullable().optional(),
  channel: z.nativeEnum(TransmittalChannel).optional(),
  responseDays: z.number().int().min(1).max(365).nullable().optional(),
  milestoneId: uuid.nullable().optional(),
  replacesId: uuid.nullable().optional(),
  items: z.array(itemSchema).max(100).default([]),
});
const transmittalPatch = transmittalSchema.omit({ milestoneId: true, replacesId: true, recipientUserId: true }).partial();
const receiveSchema = z.object({ receiptRef: ref, receiptVersionId: uuid.nullable().optional(), receivedAt: isoDate.nullable().optional() });
const decideSchema = z.object({ decision: z.enum(['ACCEPTE', 'ACCEPTE_RESERVES', 'REFUSE']), comment: optionalText, reserves: z.array(z.string().trim().min(1).max(1000)).max(50).optional() });
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const correctionSchema = z.object({ correction: requiredText.max(2000) });

/** Synchronisation inter-acteurs (CDC ARCHIVA v2.2 §29) : jalons externes et bordereaux de transmission. */
@Controller()
export class CoordinationController {
  constructor(
    private readonly milestones: MilestonesService,
    private readonly transmittals: TransmittalsService,
  ) {}

  // --- Jalons externes ---
  @Get('milestones/catalog') @RequirePermission('dossier.read')
  catalog() { return this.milestones.catalog(); }

  @Get('dossiers/:id/milestones') @RequirePermission('dossier.read')
  listMilestones(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.milestones.list(user, id); }

  @Post('dossiers/:id/milestones') @RequirePermission('milestone.manage')
  createMilestone(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(milestoneSchema)) body: z.infer<typeof milestoneSchema>) { return this.milestones.create(user, id, body); }

  @Get('milestones/:id') @RequirePermission('dossier.read')
  getMilestone(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.milestones.get(user, id); }

  @Patch('milestones/:id') @RequirePermission('milestone.manage')
  updateMilestone(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(milestonePatch)) body: z.infer<typeof milestonePatch>) { return this.milestones.update(user, id, body); }

  @Post('milestones/:id/status') @RequirePermission('milestone.manage')
  moveMilestone(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(moveSchema)) body: z.infer<typeof moveSchema>) { return this.milestones.move(user, id, body); }

  // --- Bordereaux de transmission ---
  @Get('transmittals/kinds') @RequirePermission('dossier.read')
  kinds() { return this.transmittals.kinds(); }

  @Get('transmittals/inbox') @RequirePermission('dossier.read')
  inbox(@CurrentUser() user: AuthUser) { return this.transmittals.inbox(user); }

  @Get('transmittals/verify/:code') @RequirePermission('dossier.read')
  verify(@Param('code') code: string) { return this.transmittals.verify(code); }

  @Get('dossiers/:id/transmittals') @RequirePermission('dossier.read')
  listTransmittals(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.transmittals.list(user, id); }

  @Post('dossiers/:id/transmittals') @RequirePermission('transmittal.manage')
  createTransmittal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(transmittalSchema)) body: z.infer<typeof transmittalSchema>) { return this.transmittals.create(user, id, body); }

  @Get('transmittals/:id') @RequirePermission('dossier.read')
  getTransmittal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.transmittals.get(user, id); }

  @Patch('transmittals/:id') @RequirePermission('transmittal.manage')
  updateTransmittal(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(transmittalPatch)) body: z.infer<typeof transmittalPatch>) { return this.transmittals.update(user, id, body); }

  @Post('transmittals/:id/issue') @RequirePermission('transmittal.manage')
  issue(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.transmittals.issue(user, id); }

  /** Accusé de réception : par le destinataire interne, ou par l'émetteur avec preuve de dépôt (EF-SY-11). */
  @Post('transmittals/:id/receive') @RequirePermission('dossier.read')
  receive(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(receiveSchema)) body: z.infer<typeof receiveSchema>) { return this.transmittals.receive(user, id, body); }

  @Post('transmittals/:id/review') @RequirePermission('dossier.read')
  review(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.transmittals.startReview(user, id); }

  @Post('transmittals/:id/decide') @RequirePermission('dossier.read')
  decide(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(decideSchema)) body: z.infer<typeof decideSchema>) { return this.transmittals.decide(user, id, body); }

  @Post('transmittals/:id/cancel') @RequirePermission('transmittal.manage')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.transmittals.cancel(user, id, body.reason); }

  @Post('transmittal-reserves/:id/correct') @RequirePermission('transmittal.manage')
  correct(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(correctionSchema)) body: z.infer<typeof correctionSchema>) { return this.transmittals.correctReserve(user, id, body.correction); }

  /** Exécution immédiate des relances (le job quotidien tourne à 7 h 15) ; `at` simule une date de passage. */
  @Post('admin/transmittals/reminders') @RequirePermission('user.manage')
  runReminders(@Body(new ZodPipe(z.object({ at: isoDate.optional() }))) body: { at?: Date }) { return this.transmittals.remindDue(body.at ?? new Date()); }

  @Post('transmittal-reserves/:id/lift') @RequirePermission('dossier.read')
  lift(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.transmittals.liftReserve(user, id); }
}
