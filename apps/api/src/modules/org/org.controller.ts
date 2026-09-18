import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { OrgUnitType } from '@prisma/client';
import { z } from 'zod';
import { optionalText, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { RequirePermission } from '../auth/decorators';
import { OrgService } from './org.service';

const branchSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9]{2,10}$/, 'Code : 2 à 10 lettres majuscules ou chiffres'),
  name: requiredText.max(120),
  city: optionalText,
  address: optionalText,
  phone: optionalText,
  isHeadOffice: z.boolean().default(false),
  active: z.boolean().default(true),
});
/** Création d'une agence : son unité organisationnelle (type agence) peut être créée en même temps. */
const createBranchSchema = branchSchema.extend({
  unit: z.object({ managerId: uuid.nullable().optional(), parentId: uuid.nullable().optional() }).nullable().optional(),
});
const unitSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_-]{2,30}$/),
  name: requiredText.max(120),
  type: z.nativeEnum(OrgUnitType),
  parentId: uuid.nullable().optional(),
  branchId: uuid.nullable().optional(),
  managerId: uuid.nullable().optional(),
  active: z.boolean().default(true),
});

@Controller()
export class OrgController {
  constructor(private readonly org: OrgService) {}

  @Get('branches')
  listBranches() {
    return this.org.listBranches();
  }

  @Post('branches')
  @RequirePermission('org.manage')
  createBranch(@Body(new ZodPipe(createBranchSchema)) body: z.infer<typeof createBranchSchema>) {
    return this.org.createBranch(body);
  }

  @Patch('branches/:id')
  @RequirePermission('org.manage')
  updateBranch(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(branchSchema.partial())) body: Partial<z.infer<typeof branchSchema>>) {
    return this.org.updateBranch(id, body);
  }

  @Get('org-units')
  listUnits() {
    return this.org.listUnits();
  }

  @Get('org-units/tree')
  tree() {
    return this.org.tree();
  }

  @Post('org-units')
  @RequirePermission('org.manage')
  createUnit(@Body(new ZodPipe(unitSchema)) body: z.infer<typeof unitSchema>) {
    return this.org.createUnit(body);
  }

  @Patch('org-units/:id')
  @RequirePermission('org.manage')
  updateUnit(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(unitSchema.partial())) body: Partial<z.infer<typeof unitSchema>>) {
    return this.org.updateUnit(id, body);
  }
}
