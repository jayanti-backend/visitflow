import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module.js';
import { InfraModule } from './infra/infra.module.js';
import { SettingsModule } from './settings/settings.module.js';

/**
 * Background worker: no HTTP. Hosts (from M4 on) the outbox relay, the minute
 * time-trigger scanner, notification dispatch, EOD and retention jobs.
 */
@Module({
  imports: [InfraModule, AuditModule, SettingsModule],
})
export class WorkerModule {}
