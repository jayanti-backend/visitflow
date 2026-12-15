import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  CreateUserInput,
  SetRolePermissionsInput,
  SetUserRolesInput,
  SetUserStatusInput,
  UpdateUserInput,
  UserListQuery,
} from '@visitflow/contracts';
import type { Permission } from '@visitflow/domain';
import type { z } from 'zod';
import { CurrentUser, type Principal, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { RolesService } from './roles.service.js';
import { UsersService } from './users.service.js';

const uuid = new ParseUUIDPipe();

@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  @RequirePermissions('user:read')
  list(@Query(zod(UserListQuery)) q: UserListQuery) {
    return this.users.list(q);
  }

  @Get(':id')
  @RequirePermissions('user:read')
  get(@Param('id', uuid) id: string) {
    return this.users.get(id);
  }

  @Post()
  @RequirePermissions('user:manage')
  create(@Body(zod(CreateUserInput)) body: CreateUserInput) {
    return this.users.create(body);
  }

  @Patch(':id')
  @RequirePermissions('user:manage')
  update(@Param('id', uuid) id: string, @Body(zod(UpdateUserInput)) body: UpdateUserInput) {
    return this.users.update(id, body);
  }

  @Put(':id/roles')
  @RequirePermissions('user:manage')
  setRoles(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(SetUserRolesInput)) body: SetUserRolesInput) {
    return this.users.setRoles(me.id, id, body.roles);
  }

  @Put(':id/status')
  @RequirePermissions('user:manage')
  setStatus(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(SetUserStatusInput)) body: z.infer<typeof SetUserStatusInput>) {
    return this.users.setStatus(me.id, id, body.status);
  }
}

@Controller()
export class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get('roles')
  @RequirePermissions('user:read')
  list() {
    return this.roles.list();
  }

  @Get('permissions')
  @RequirePermissions('role:manage')
  permissions() {
    return this.roles.listPermissions();
  }

  @Put('roles/:id/permissions')
  @RequirePermissions('role:manage')
  setPermissions(@Param('id', uuid) id: string, @Body(zod(SetRolePermissionsInput)) body: SetRolePermissionsInput) {
    return this.roles.setPermissions(id, body.permissions as Permission[]);
  }
}
