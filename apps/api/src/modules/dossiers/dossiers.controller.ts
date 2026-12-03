import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { ZodPipe } from '../../common/validation/zod';
import { AuditService } from '../audit/audit.service';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { ScopeService } from '../scope/scope.service';
import { DossierStateService } from '../workflow/dossier-state.service';
import {
  addChecklistItemSchema,
  checklistItemSchema,
  createDossierSchema,
  duplicatesSchema,
  listDossiersSchema,
  qualifySchema,
  reasonSchema,
  stateActionSchema,
  updateDossierSchema,
} from './dossiers.schemas';
import { DossiersService } from './dossiers.service';

@Controller('dossiers')
export class DossiersController {
  constructor(
    private readonly dossiers: DossiersService,
    private readonly audit: AuditService,
    private readonly scope: ScopeService,
    private readonly states: DossierStateService,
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

  /** État CDC v2.2, historique des états et actions possibles pour l'utilisateur. */
  @Get(':id/state')
  @RequirePermission('dossier.read')
  state(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.states.overview(user, id);
  }

  /** Action explicite sur l'état (réception, attente, suspension, litige, clôture, archivage…) ; la permission dépend de l'action. */
  @Post(':id/state')
  @RequirePermission('dossier.read')
  stateAction(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(stateActionSchema)) body: z.infer<typeof stateActionSchema>) {
    return this.dossiers.stateAction(user, id, body);
  }

  /** Préparation à l'archivage probant : contrôle PDF/A et durée de conservation. */
  @Get(':id/archive-readiness')
  @RequirePermission('dossier.read')
  async archiveReadiness(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const { docs: _d, versionStates: _v, ...summary } = await this.states.archiveReadiness(user, id);
    return summary;
  }

  /** Bordereau de versement probant (BV-AAAA-NNNNN) d'un dossier archivé. */
  @Get(':id/archive-package')
  @RequirePermission('dossier.read')
  archivePackage(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.states.getArchivePackage(user, id);
  }

  /** Vérification d'intégrité cryptographique du bordereau, des fichiers GED sur disque et de la chaîne d'audit. */
  @Post(':id/archive-package/verify')
  @RequirePermission('dossier.read')
  verifyArchivePackage(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.states.verifyArchivePackage(user, id);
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
