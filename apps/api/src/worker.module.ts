import { Module } from '@nestjs/common';
import { AuditModule } from './audit/audit.module.js';
import { CandidatesModule } from './candidates/candidates.module.js';
import { EodModule } from './eod/eod.module.js';
import { InfraModule } from './infra/infra.module.js';
import { EventHandlers } from './jobs/event-handlers.js';
import { RetentionJob } from './jobs/retention.js';
import { OutboxRelay, Scanner } from './jobs/scanner.js';
import { WorkerRunner } from './jobs/worker-runner.js';
import { MediaModule } from './media/media.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrgModule } from './org/org.module.js';
import { PresenceModule } from './presence/presence.module.js';
import { RealtimeModule } from './realtime/realtime.js';
import { SettingsModule } from './settings/settings.module.js';
import { VisitsModule } from './visits/visits.module.js';

/** Background worker process: no HTTP server. */
@Module({
  imports: [
    InfraModule,
    AuditModule,
    SettingsModule,
    OrgModule,
    RealtimeModule,
    NotificationsModule,
    CandidatesModule,
    PresenceModule,
    VisitsModule,
    MediaModule,
    EodModule,
  ],
  providers: [EventHandlers, Scanner, OutboxRelay, RetentionJob, WorkerRunner],
  exports: [Scanner, OutboxRelay, RetentionJob, EventHandlers],
})
export class WorkerModule {}
