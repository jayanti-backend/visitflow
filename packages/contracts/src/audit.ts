import { z } from 'zod';
import { IsoDateTime, PageQuery, Uuid, page } from './common.js';

export const AuditLog = z.object({
  id: Uuid,
  at: IsoDateTime,
  actorUserId: Uuid.nullable(),
  actorName: z.string().nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string().nullable(),
  before: z.unknown().nullable(),
  after: z.unknown().nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
});
export type AuditLog = z.infer<typeof AuditLog>;
export const AuditLogPage = page(AuditLog);

export const AuditLogQuery = PageQuery.extend({
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  actorUserId: Uuid.optional(),
  action: z.string().optional(),
  from: IsoDateTime.optional(),
  to: IsoDateTime.optional(),
});
export type AuditLogQuery = z.infer<typeof AuditLogQuery>;
