import { Module } from '@nestjs/common';
import { RolesController, UsersController } from './iam.controller.js';
import { RolesService } from './roles.service.js';
import { UsersService } from './users.service.js';

@Module({
  controllers: [UsersController, RolesController],
  providers: [UsersService, RolesService],
  exports: [UsersService],
})
export class IamModule {}
