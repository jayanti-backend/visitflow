import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuditModule } from './audit/audit.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ErrorFilter } from './common/error.filter.js';
import { HealthModule } from './health/health.module.js';
import { IamModule } from './iam/iam.module.js';
import { InfraModule } from './infra/infra.module.js';
import { OrgModule } from './org/org.module.js';
import { SettingsModule } from './settings/settings.module.js';

@Module({
  imports: [InfraModule, AuditModule, AuthModule, SettingsModule, IamModule, OrgModule, HealthModule],
  providers: [{ provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
