import { Global, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AccessGuard } from './access.guard.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OidcService } from './oidc.service.js';
import { PrincipalService } from './principal.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [OidcService, AuthService, PrincipalService, { provide: APP_GUARD, useClass: AccessGuard }],
  exports: [PrincipalService],
})
export class AuthModule {}
