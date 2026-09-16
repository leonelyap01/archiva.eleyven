import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { HierarchyLevel } from '@prisma/client';
import { z } from 'zod';
import { money, optionalText, pagination, requiredText, uuid, ZodPipe } from '../../common/validation/zod';
import { AuthUser } from '../auth/auth.types';
import { CurrentUser, RequirePermission } from '../auth/decorators';
import { UsersService } from './users.service';

const listSchema = pagination.extend({
  q: z.string().trim().max(100).optional(),
  orgUnitId: uuid.optional(),
  branchId: uuid.optional(),
  managerId: uuid.optional(),
  active: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});

const createSchema = z.object({
  email: z.string().email(),
  password: z.string().max(200).optional(),
  firstName: requiredText.max(80),
  lastName: requiredText.max(80),
  jobTitle: optionalText,
  phone: optionalText,
  matricule: optionalText,
  hierarchyLevel: z.nativeEnum(HierarchyLevel).default('EMPLOYE'),
  orgUnitId: uuid.nullable().optional(),
  branchId: uuid.nullable().optional(),
  managerId: uuid.nullable().optional(),
  hourlyCost: money.nullable().optional(),
  roleCodes: z.array(z.string().max(50)).default([]),
});
const updateSchema = createSchema.omit({ email: true, password: true, roleCodes: true }).partial();
const rolesSchema = z.object({ roleCodes: z.array(z.string().max(50)) });
const activeSchema = z.object({ reason: optionalText });
const roleCreateSchema = z.object({ code: z.string().regex(/^[A-Z0-9_]{2,50}$/i), name: requiredText.max(100), description: optionalText, permissionCodes: z.array(z.string()).default([]) });
const roleUpdateSchema = z.object({ name: requiredText.max(100).optional(), description: optionalText, permissionCodes: z.array(z.string()).optional() });

@Controller()
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get('users')
  @RequirePermission('user.read')
  list(@Query(new ZodPipe(listSchema)) q: z.infer<typeof listSchema>) {
    return this.users.list(q);
  }

  @Get('users/:id')
  @RequirePermission('user.read')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.users.get(id);
  }

  @Post('users')
  @RequirePermission('user.manage')
  create(@Body(new ZodPipe(createSchema)) body: z.infer<typeof createSchema>) {
    return this.users.create(body);
  }

  @Patch('users/:id')
  @RequirePermission('user.manage')
  update(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(updateSchema)) body: z.infer<typeof updateSchema>) {
    return this.users.update(id, body);
  }

  @Post('users/:id/deactivate')
  @RequirePermission('user.manage')
  deactivate(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(activeSchema)) body: z.infer<typeof activeSchema>, @CurrentUser() user: AuthUser) {
    return this.users.setActive(id, false, body.reason ?? undefined, user.id);
  }

  @Post('users/:id/reactivate')
  @RequirePermission('user.manage')
  reactivate(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(activeSchema)) body: z.infer<typeof activeSchema>) {
    return this.users.setActive(id, true, body.reason ?? undefined);
  }

  @Put('users/:id/roles')
  @RequirePermission('role.manage')
  setRoles(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(rolesSchema)) body: z.infer<typeof rolesSchema>) {
    return this.users.setRoles(id, body.roleCodes);
  }

  @Post('users/:id/reset-password')
  @RequirePermission('user.manage')
  resetPassword(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    return this.users.resetPassword(id, user.id);
  }

  @Get('roles')
  @RequirePermission('user.read')
  listRoles() {
    return this.users.listRoles();
  }

  @Get('permissions')
  @RequirePermission('role.manage')
  listPermissions() {
    return this.users.listPermissions();
  }

  @Post('roles')
  @RequirePermission('role.manage')
  createRole(@Body(new ZodPipe(roleCreateSchema)) body: z.infer<typeof roleCreateSchema>) {
    return this.users.createRole(body);
  }

  @Patch('roles/:id')
  @RequirePermission('role.manage')
  updateRole(@Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(roleUpdateSchema)) body: z.infer<typeof roleUpdateSchema>) {
    return this.users.updateRole(id, body);
  }
}
