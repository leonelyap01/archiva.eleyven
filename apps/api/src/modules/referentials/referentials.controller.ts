import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ClientType } from '@prisma/client';
import { z } from 'zod';
import { optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { RequirePermission } from '../auth/decorators';
import { ReferentialsService } from './referentials.service';

const code = z.string().trim().regex(/^[A-Z0-9_-]{2,20}$/, 'Code : 2 à 20 caractères A-Z, 0-9, _ ou -');
const listSchema = pagination.extend({ q: z.string().trim().max(100).optional(), active: z.enum(['true', 'false']).transform((v) => v === 'true').optional() });

const clientSchema = z.object({
  code: code.optional(),
  type: z.nativeEnum(ClientType),
  name: requiredText.max(160),
  firstName: optionalText,
  idDocument: optionalText,
  taxNumber: optionalText,
  phone: optionalText,
  email: z.string().email().optional().nullable(),
  address: optionalText,
  city: optionalText,
  notes: optionalText,
});
const partnerSchema = z.object({ code: code.optional(), name: requiredText.max(160), conventionRef: optionalText, contactName: optionalText, phone: optionalText, email: z.string().email().optional().nullable() });
const referrerSchema = z.object({ code: code.optional(), name: requiredText.max(160), phone: optionalText, email: z.string().email().optional().nullable(), remunerationRules: optionalText });
const checklistSchema = z.array(z.object({ label: requiredText.max(200), mandatory: z.boolean().default(true), position: z.number().int().min(0).default(0) }));
const serviceTypeSchema = z.object({
  code,
  name: requiredText.max(120),
  description: optionalText,
  defaultSlaDays: z.number().int().positive().nullable().optional(),
  workflowTemplateId: uuid.nullable().optional(),
  active: z.boolean().default(true),
  checklist: checklistSchema.optional(),
});
const stepsSchema = z.array(
  z.object({
    position: z.number().int().min(1),
    code: z.string().trim().regex(/^[A-Z0-9_-]{2,30}$/),
    name: requiredText.max(120),
    description: optionalText,
    slaHours: z.number().int().positive().nullable().optional(),
    requiresControl: z.boolean().default(false),
    requiresValidation: z.boolean().default(false),
    segregationOfDuties: z.boolean().default(true),
  }),
);
const workflowSchema = z.object({ code: z.string().trim().regex(/^[A-Z0-9_-]{2,30}$/), name: requiredText.max(120), description: optionalText, active: z.boolean().default(true), steps: stepsSchema.min(1) });

@Controller()
export class ReferentialsController {
  constructor(private readonly refs: ReferentialsService) {}

  // --- Clients ---
  @Get('clients') @RequirePermission('referential.read')
  listClients(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) { return this.refs.listClients(q); }

  @Get('clients/:id') @RequirePermission('referential.read')
  getClient(@Param('id', ParseUUIDPipe) id: string) { return this.refs.getClient(id); }

  @Post('clients') @RequirePermission('referential.manage')
  createClient(@Body(new ZodPipe(clientSchema)) body: z.infer<typeof clientSchema>) { return this.refs.createClient(body); }

  @Patch('clients/:id') @RequirePermission('referential.manage')
  updateClient(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(clientSchema.partial())) body: Partial<z.infer<typeof clientSchema>>) { return this.refs.updateClient(id, body); }

  // --- Partenaires / apporteurs ---
  @Get('partners') @RequirePermission('referential.read')
  listPartners(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) { return this.refs.listPartners(q); }

  @Post('partners') @RequirePermission('referential.manage')
  createPartner(@Body(new ZodPipe(partnerSchema)) body: z.infer<typeof partnerSchema>) { return this.refs.createPartner(body); }

  @Patch('partners/:id') @RequirePermission('referential.manage')
  updatePartner(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(partnerSchema.partial())) body: Partial<z.infer<typeof partnerSchema>>) { return this.refs.updatePartner(id, body); }

  @Get('referrers') @RequirePermission('referential.read')
  listReferrers(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) { return this.refs.listReferrers(q); }

  @Post('referrers') @RequirePermission('referential.manage')
  createReferrer(@Body(new ZodPipe(referrerSchema)) body: z.infer<typeof referrerSchema>) { return this.refs.createReferrer(body); }

  @Patch('referrers/:id') @RequirePermission('referential.manage')
  updateReferrer(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(referrerSchema.partial())) body: Partial<z.infer<typeof referrerSchema>>) { return this.refs.updateReferrer(id, body); }

  // --- Prestations & workflows ---
  @Get('service-types') @RequirePermission('referential.read')
  listServiceTypes() { return this.refs.listServiceTypes(); }

  @Post('service-types') @RequirePermission('referential.manage')
  createServiceType(@Body(new ZodPipe(serviceTypeSchema)) body: z.infer<typeof serviceTypeSchema>) { return this.refs.createServiceType(body); }

  @Patch('service-types/:id') @RequirePermission('referential.manage')
  updateServiceType(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(serviceTypeSchema.partial())) body: Partial<z.infer<typeof serviceTypeSchema>>) { return this.refs.updateServiceType(id, body); }

  @Get('workflow-templates') @RequirePermission('referential.read')
  listWorkflows() { return this.refs.listWorkflowTemplates(); }

  @Post('workflow-templates') @RequirePermission('referential.manage')
  createWorkflow(@Body(new ZodPipe(workflowSchema)) body: z.infer<typeof workflowSchema>) { return this.refs.createWorkflowTemplate(body); }

  @Put('workflow-templates/:id/steps') @RequirePermission('referential.manage')
  replaceSteps(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(stepsSchema.min(1))) body: z.infer<typeof stepsSchema>) { return this.refs.replaceWorkflowSteps(id, body); }
}
