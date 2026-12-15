import { z } from 'zod';
import { ALL_PERMISSIONS, ROLES } from '@visitflow/domain';
import { IsoDateTime, PageQuery, Uuid, page } from './common.js';

export const RoleCode = z.enum(ROLES);
export const PermissionCode = z.enum(ALL_PERMISSIONS as [string, ...string[]]);

export const Me = z.object({
  id: Uuid,
  email: z.string(),
  name: z.string(),
  roles: z.array(RoleCode),
  permissions: z.array(z.string()),
  homeLocationId: Uuid.nullable(),
});
export type Me = z.infer<typeof Me>;

export const UserStatus = z.enum(['ACTIVE', 'DISABLED']);

export const User = z.object({
  id: Uuid,
  email: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  status: UserStatus,
  roles: z.array(RoleCode),
  homeLocationId: Uuid.nullable(),
  lastLoginAt: IsoDateTime.nullable(),
  version: z.number().int(),
  createdAt: IsoDateTime,
});
export type User = z.infer<typeof User>;
export const UserPage = page(User);

const name = z.string().trim().min(2).max(120);
const phone = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, 'Phone must be in international format, e.g. +919876543210');

export const CreateUserInput = z.object({
  email: z.email().trim().toLowerCase(),
  name,
  phone: phone.nullish(),
  roles: z.array(RoleCode).min(1),
  homeLocationId: Uuid.nullish(),
});
export type CreateUserInput = z.infer<typeof CreateUserInput>;

export const UpdateUserInput = z.object({
  version: z.number().int(),
  name: name.optional(),
  phone: phone.nullish(),
  homeLocationId: Uuid.nullish(),
});
export type UpdateUserInput = z.infer<typeof UpdateUserInput>;

export const SetUserRolesInput = z.object({ roles: z.array(RoleCode) });
export type SetUserRolesInput = z.infer<typeof SetUserRolesInput>;

export const SetUserStatusInput = z.object({ status: UserStatus });

export const UserListQuery = PageQuery.extend({
  q: z.string().trim().max(100).optional(),
  role: RoleCode.optional(),
  status: UserStatus.optional(),
});
export type UserListQuery = z.infer<typeof UserListQuery>;

export const RoleWithPermissions = z.object({
  id: Uuid,
  code: RoleCode,
  name: z.string(),
  isSystem: z.boolean(),
  permissions: z.array(z.string()),
});
export type RoleWithPermissions = z.infer<typeof RoleWithPermissions>;

export const PermissionInfo = z.object({ code: z.string(), description: z.string() });

export const SetRolePermissionsInput = z.object({ permissions: z.array(PermissionCode) });
export type SetRolePermissionsInput = z.infer<typeof SetRolePermissionsInput>;

export const DevLoginInput = z.object({ email: z.email() });
