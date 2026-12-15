import { Controller, Get, Query } from '@nestjs/common';
import { AuditLogQuery } from '@visitflow/contracts';
import { CurrentUser, type Principal, RequireAnyPermission } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { AuditService } from './audit.service.js';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** Admins see everything; anyone else with dashboard access sees only their own actions. */
  @Get()
  @RequireAnyPermission('audit:read', 'dashboard:ta')
  list(@Query(zod(AuditLogQuery)) q: AuditLogQuery, @CurrentUser() me: Principal) {
    return this.audit.list(q, me.permissions.has('audit:read') ? undefined : me.id);
  }
}
