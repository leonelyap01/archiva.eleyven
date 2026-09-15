import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { ScopeService } from '../scope/scope.service';
import {
  addChecklistItemSchema,
  checklistItemSchema,
  createDossierSchema,
  duplicatesSchema,
  listDossiersSchema,
  qualifySchema,
  reasonSchema,
  updateDossierSchema,
} from './dossiers.schemas';
import { DossiersService } from './dossiers.service';

@Controller('dossiers')
export class DossiersController {
  constructor(
    private readonly dossiers: DossiersService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
  ) {}

  @Get()
  @RequirePermission('dossier.read')
  list(@CurrentUser() user: AuthUser, @Query(new ZodPipe(listDossiersSchema)) q: z.infer<typeof listDossiersSchema>) {
    return this.dossiers.list(user, q);
  }

  @Get('duplicates')
  @RequirePermission('dossier.create')
  duplicates(@Query(new ZodPipe(duplicatesSchema)) q: z.infer<typeof duplicatesSchema>) {
    return this.dossiers.findDuplicates(q);
  }

  @Post()
  @RequirePermission('dossier.create')
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(createDossierSchema)) body: z.infer<typeof createDossierSchema>) {
    return this.dossiers.create(user, body);
  }

  @Get(':id')
  @RequirePermission('dossier.read')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.dossiers.get360(user, id);
  }

  @Get(':id/timeline')
  @RequirePermission('dossier.read')
  async timeline(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.scope.assertDossierAccess(user, id);
    return this.audit.timeline(id);
  }

  @Patch(':id')
  @RequirePermission('dossier.update')
  update(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateDossierSchema)) body: z.infer<typeof updateDossierSchema>) {
    return this.dossiers.update(user, id, body);
  }

  @Post(':id/checklist')
  @RequirePermission('dossier.update')
  addChecklistItem(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(addChecklistItemSchema)) body: z.infer<typeof addChecklistItemSchema>) {
    return this.dossiers.addChecklistItem(user, id, body);
  }

  @Patch(':id/checklist/:itemId')
  @RequirePermission('dossier.update')
  setChecklistItem(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('itemId', ParseUUIDPipe) itemId: string,
    @Body(new ZodPipe(checklistItemSchema)) body: z.infer<typeof checklistItemSchema>,
  ) {
    return this.dossiers.setChecklistItem(user, id, itemId, body);
  }

  @Post(':id/qualify')
  @RequirePermission('dossier.qualify')
  qualify(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(qualifySchema)) body: z.infer<typeof qualifySchema>) {
    return this.dossiers.qualify(user, id, body);
  }

  @Post(':id/cancel')
  @RequirePermission('dossier.cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.dossiers.cancel(user, id, body.reason);
  }

  @Post(':id/reopen')
  @RequirePermission('dossier.reopen')
  reopen(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(reasonSchema)) body: z.infer<typeof reasonSchema>) {
    return this.dossiers.reopen(user, id, body.reason);
  }
}
