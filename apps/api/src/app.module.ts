import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { CandidatesModule } from './candidates/candidates.module.js';
import { ErrorFilter } from './common/error.filter.js';
import { DashboardsModule } from './dashboards/dashboards.module.js';
import { EodModule } from './eod/eod.module.js';
import { HealthModule } from './health/health.module.js';
import { IamModule } from './iam/iam.module.js';
import { InfraModule } from './infra/infra.module.js';
import { InterviewsModule } from './interviews/interviews.module.js';
import { MediaModule } from './media/media.module.js';
import { NotificationsModule } from './notifications/notifications.module.js';
import { OrgModule } from './org/org.module.js';
import { PresenceModule } from './presence/presence.module.js';
import { RealtimeModule } from './realtime/realtime.js';
import { SettingsModule } from './settings/settings.module.js';
import { VisitsModule } from './visits/visits.module.js';

@Module({
  imports: [
    InfraModule,
    AuditModule,
    AuthModule,
    SettingsModule,
    RealtimeModule,
    NotificationsModule,
    OrgModule,
    IamModule,
    CandidatesModule,
    PresenceModule,
    InterviewsModule,
    VisitsModule,
    MediaModule,
    EodModule,
    DashboardsModule,
    HealthModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
