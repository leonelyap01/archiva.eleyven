import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ClientType, PartyProofKind, PartyRole } from '@prisma/client';
import { z } from 'zod';
import { isoDate, optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { PartiesService } from './parties.service';

const partySchema = z.object({
  type: z.nativeEnum(ClientType).default('PERSONNE_PHYSIQUE'),
  name: requiredText.max(200),
  firstName: z.string().trim().max(200).nullable().optional(),
  birthDate: isoDate.nullable().optional(),
  birthPlace: z.string().trim().max(120).nullable().optional(),
  idType: z.string().trim().max(40).nullable().optional(),
  idNumber: z.string().trim().max(60).nullable().optional(),
  phone: z.string().trim().max(40).nullable().optional(),
  email: z.string().trim().email().max(200).nullable().optional().or(z.literal('').transform(() => null)),
  address: optionalText,
  clientId: uuid.nullable().optional(),
  notes: optionalText,
});
const createSchema = partySchema.extend({ ignoreDuplicates: z.boolean().default(false) });
const listSchema = pagination.extend({ q: z.string().trim().max(120).optional(), includeInactive: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });
const roleSchema = z.object({
  partyId: uuid.nullable().optional(),
  party: partySchema.nullable().optional(),
  ignoreDuplicates: z.boolean().default(false),
  role: z.nativeEnum(PartyRole),
  landObjectId: uuid.nullable().optional(),
  share: z.string().trim().max(20).nullable().optional(),
  representsId: uuid.nullable().optional(),
  notes: optionalText,
});
const proofSchema = z.object({
  kind: z.nativeEnum(PartyProofKind),
  reference: z.string().trim().max(120).nullable().optional(),
  issuedAt: isoDate.nullable().optional(),
  validUntil: isoDate.nullable().optional(),
  documentVersionId: uuid.nullable().optional(),
  dossierPartyId: uuid.nullable().optional(),
  comment: optionalText,
});
const reasonSchema = z.object({ reason: requiredText.max(1000) });
const verifySchema = z.object({ comment: optionalText });

/** Parties des dossiers et des parcelles (CDC ARCHIVA v2.2 EF-FO-04). */
@Controller()
export class PartiesController {
  constructor(private readonly parties: PartiesService) {}

  @Get('parties') @RequirePermission('party.read')
  list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) { return this.parties.list(q); }

  @Post('parties') @RequirePermission('party.manage')
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    const { ignoreDuplicates, ...input } = body;
    return this.parties.create(user, input, ignoreDuplicates);
  }

  @Get('parties/:id') @RequirePermission('party.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.parties.get(user, id); }

  @Patch('parties/:id') @RequirePermission('party.manage')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(partySchema.partial())) body: Partial<z.infer<typeof partySchema>>) { return this.parties.update(user, id, body); }

  @Post('parties/:id/deactivate') @RequirePermission('party.manage')
  deactivate(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.parties.deactivate(user, id, body.reason); }

  @Post('parties/:id/proofs') @RequirePermission('party.manage')
  addProof(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(proofSchema)) body: z.infer<typeof proofSchema>) { return this.parties.addProof(user, id, body); }

  @Post('party-proofs/:id/verify') @RequirePermission('party.manage')
  verifyProof(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(verifySchema)) body: z.infer<typeof verifySchema>) { return this.parties.verifyProof(user, id, body.comment); }

  @Get('dossiers/:id/parties') @RequirePermission('party.read')
  forDossier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('includeRemoved') includeRemoved?: string) { return this.parties.listForDossier(user, id, includeRemoved === 'true'); }

  @Post('dossiers/:id/parties') @RequirePermission('party.manage')
  addToDossier(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(roleSchema)) body: z.infer<typeof roleSchema>) { return this.parties.addToDossier(user, id, body); }

  @Post('dossier-parties/:id/remove') @RequirePermission('party.manage')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) { return this.parties.removeFromDossier(user, id, body.reason); }

  @Get('land-objects/:id/parties') @RequirePermission('party.read')
  forLandObject(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.parties.listForLandObject(user, id); }
}
