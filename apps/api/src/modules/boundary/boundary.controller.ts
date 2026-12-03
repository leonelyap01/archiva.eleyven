import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put } from '@nestjs/common';
import { Attendance, ConvocationChannel } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { BoundaryService } from './boundary.service';

const createSchema = z.object({
  landObjectId: uuid.nullable().optional(),
  scheduledAt: isoDate.nullable().optional(),
  place: z.string().trim().max(300).nullable().optional(),
  noticeDays: z.number().int().min(1).max(90).nullable().optional(),
  surveyorId: uuid.nullable().optional(),
  dossierPartyIds: z.array(uuid).max(100).optional(),
  inviteAllParties: z.boolean().optional(),
});

const updateSchema = z.object({
  landObjectId: uuid.nullable().optional(),
  scheduledAt: isoDate.nullable().optional(),
  place: z.string().trim().max(300).nullable().optional(),
  noticeDays: z.number().int().min(1).max(90).nullable().optional(),
  surveyorId: uuid.nullable().optional(),
});

const addInviteeSchema = z.object({ dossierPartyId: uuid });

const convokeInviteeSchema = z.object({
  channel: z.nativeEnum(ConvocationChannel),
  convokedAt: isoDate.nullable().optional(),
  proof: z.string().trim().max(200).nullable().optional(),
  registerMail: z.boolean().optional(),
});

const markConvokedSchema = z.object({
  scheduledAt: isoDate.nullable().optional(),
  place: z.string().trim().max(300).nullable().optional(),
  channel: z.nativeEnum(ConvocationChannel).optional(),
  convokedAt: isoDate.nullable().optional(),
  proof: z.string().trim().max(200).nullable().optional(),
  forceNotice: z.boolean().optional(),
});

const markerSchema = z.object({
  label: requiredText.max(40),
  kind: z.enum(['POSEE', 'EXISTANTE', 'RETROUVEE', 'DISPARUE']).optional(),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  notes: optionalText,
});

const holdSchema = z.object({
  heldAt: isoDate.nullable().optional(),
  sessionNotes: optionalText,
  attendance: z
    .array(
      z.object({
        inviteeId: uuid,
        attendance: z.nativeEnum(Attendance),
        representativeName: z.string().trim().max(200).nullable().optional(),
        identityChecked: z.boolean().optional(),
      }),
    )
    .max(200),
  markers: z.array(markerSchema).max(200).optional(),
});

const attachmentSchema = z.object({
  documentVersionId: uuid,
  kind: z.enum(['CONVOCATION', 'PHOTO', 'FEUILLE_PRESENCE', 'PV', 'PV_CARENCE', 'PLAN', 'AUTRE']).default('AUTRE'),
});

const minutesSchema = z.object({
  minutes: requiredText.max(40_000),
  openForSignature: z.boolean().optional(),
});

const signInviteeSchema = z.object({
  decision: z.enum(['SIGNE', 'REFUS', 'CONTESTE']),
  method: z.enum(['OTP', 'TABLETTE', 'PAPIER']).nullable().optional(),
  otpCode: z.string().trim().max(12).nullable().optional(),
  signatureImage: z.string().max(200_000).nullable().optional(),
  reason: optionalText,
});

const outcomeSchema = z.object({ note: optionalText });

const reconveneSchema = z.object({
  scheduledAt: isoDate.nullable().optional(),
  place: z.string().trim().max(300).nullable().optional(),
  noticeDays: z.number().int().min(1).max(90).nullable().optional(),
  surveyorId: uuid.nullable().optional(),
});

const cancelSchema = z.object({ reason: requiredText.max(1000) });

/** Bornage contradictoire (CDC ARCHIVA v2.2 §30.4, EF-FO-11 à 13). */
@Controller()
export class BoundaryController {
  constructor(private readonly boundary: BoundaryService) {}

  @Get('dossiers/:id/boundary-surveys')
  @RequirePermission('dossier.read')
  list(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.boundary.list(user, id);
  }

  @Post('dossiers/:id/boundary-surveys')
  @RequirePermission('boundary.manage')
  create(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    return this.boundary.create(user, id, body);
  }

  @Get('boundary-surveys/:id')
  @RequirePermission('dossier.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.boundary.get(user, id);
  }

  @Patch('boundary-surveys/:id')
  @RequirePermission('boundary.manage')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    return this.boundary.update(user, id, body);
  }

  @Post('boundary-surveys/:id/invitees')
  @RequirePermission('boundary.manage')
  addInvitee(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addInviteeSchema)) body: z.infer<typeof addInviteeSchema>) {
    return this.boundary.addInvitee(user, id, body.dossierPartyId);
  }

  @Delete('boundary-surveys/:id/invitees/:inviteeId')
  @RequirePermission('boundary.manage')
  removeInvitee(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('inviteeId', ParseUUIDPipe) inviteeId: string) {
    return this.boundary.removeInvitee(user, id, inviteeId);
  }

  @Post('boundary-surveys/:id/invitees/:inviteeId/convoke')
  @RequirePermission('boundary.manage')
  convokeInvitee(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('inviteeId', ParseUUIDPipe) inviteeId: string, @Body(new ZodPipe(convokeInviteeSchema)) body: z.infer<typeof convokeInviteeSchema>) {
    return this.boundary.convokeInvitee(user, id, inviteeId, body);
  }

  @Post('boundary-surveys/:id/convoke')
  @RequirePermission('boundary.manage')
  markConvoked(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(markConvokedSchema)) body: z.infer<typeof markConvokedSchema>) {
    return this.boundary.markConvoked(user, id, body);
  }

  @Post('boundary-surveys/:id/hold')
  @RequirePermission('boundary.manage')
  hold(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(holdSchema)) body: z.infer<typeof holdSchema>) {
    return this.boundary.holdSession(user, id, body);
  }

  @Post('boundary-surveys/:id/markers')
  @RequirePermission('boundary.manage')
  addMarker(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(markerSchema)) body: z.infer<typeof markerSchema>) {
    return this.boundary.addMarker(user, id, body);
  }

  @Delete('boundary-surveys/:id/markers/:markerId')
  @RequirePermission('boundary.manage')
  removeMarker(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('markerId', ParseUUIDPipe) markerId: string) {
    return this.boundary.removeMarker(user, id, markerId);
  }

  @Post('boundary-surveys/:id/attachments')
  @RequirePermission('boundary.manage')
  addAttachment(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(attachmentSchema)) body: z.infer<typeof attachmentSchema>) {
    return this.boundary.addAttachment(user, id, body);
  }

  @Put('boundary-surveys/:id/minutes')
  @RequirePermission('boundary.manage')
  saveMinutes(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(minutesSchema)) body: z.infer<typeof minutesSchema>) {
    return this.boundary.saveMinutes(user, id, body);
  }

  @Post('boundary-surveys/:id/sign-surveyor')
  @RequirePermission('boundary.sign')
  signSurveyor(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.boundary.signSurveyor(user, id);
  }

  @Post('boundary-surveys/:id/invitees/:inviteeId/otp')
  @RequirePermission('boundary.manage')
  sendOtp(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('inviteeId', ParseUUIDPipe) inviteeId: string) {
    return this.boundary.sendInviteeOtp(user, id, inviteeId);
  }

  @Post('boundary-surveys/:id/invitees/:inviteeId/sign')
  @RequirePermission('boundary.manage')
  signInvitee(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('inviteeId', ParseUUIDPipe) inviteeId: string, @Body(new ZodPipe(signInviteeSchema)) body: z.infer<typeof signInviteeSchema>) {
    return this.boundary.recordInviteeDecision(user, id, inviteeId, body);
  }

  @Post('boundary-surveys/:id/outcome')
  @RequirePermission('boundary.manage')
  outcome(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(outcomeSchema)) body: z.infer<typeof outcomeSchema>) {
    return this.boundary.finalizeOutcome(user, id, body.note);
  }

  @Post('boundary-surveys/:id/reconvene')
  @RequirePermission('boundary.manage')
  reconvene(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reconveneSchema)) body: z.infer<typeof reconveneSchema>) {
    return this.boundary.reconvene(user, id, body);
  }

  @Post('boundary-surveys/:id/close')
  @RequirePermission('boundary.manage')
  close(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.boundary.close(user, id);
  }

  @Post('boundary-surveys/:id/cancel')
  @RequirePermission('boundary.manage')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(cancelSchema)) body: z.infer<typeof cancelSchema>) {
    return this.boundary.cancel(user, id, body.reason);
  }
}
