import { sql } from 'drizzle-orm';
import { boolean, index, pgEnum, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { ROLES } from '@visitflow/domain';
import { id, timestamps, tstz, version } from './_common.js';
import { locations } from './org.js';

export const userStatus = pgEnum('user_status', ['ACTIVE', 'DISABLED']);
export const roleCode = pgEnum('role_code', ROLES);

export const users = pgTable(
  'users',
  {
    id: id(),
    email: text().notNull(),
    name: text().notNull(),
    phone: text(),
    status: userStatus().notNull().default('ACTIVE'),
    /** OIDC `sub` from the company IdP; null until first SSO login. */
    idpSubject: text(),
    homeLocationId: uuid().references(() => locations.id),
    lastLoginAt: tstz(),
    version: version(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex('users_email_lower_uq').on(sql`lower(${t.email})`),
    uniqueIndex('users_idp_subject_uq').on(t.idpSubject),
  ],
);

export const roles = pgTable('roles', {
  id: id(),
  code: roleCode().notNull().unique(),
  name: text().notNull(),
  description: text(),
  isSystem: boolean().notNull().default(true),
  ...timestamps,
});

/** Synced from @visitflow/domain PERMISSIONS on seed; codes are never edited in the UI. */
export const permissions = pgTable('permissions', {
  code: text().primaryKey(),
  description: text().notNull(),
});

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionCode: text()
      .notNull()
      .references(() => permissions.code, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })],
);

export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    grantedBy: uuid().references(() => users.id),
    grantedAt: tstz().notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] }), index().on(t.roleId)],
);
