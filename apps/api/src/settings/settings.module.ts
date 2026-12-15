import { Body, Controller, Get, Global, Module, Patch } from '@nestjs/common';
import { PatchSettingsInput } from '@visitflow/contracts';
import { RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { SettingsService } from './settings.service.js';

@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermissions('settings:read')
  get() {
    return this.settings.get(null);
  }

  @Patch()
  @RequirePermissions('settings:manage')
  patch(@Body(zod(PatchSettingsInput)) body: PatchSettingsInput) {
    return this.settings.patchGlobal(body);
  }
}

@Global()
@Module({
  controllers: [SettingsController],
  providers: [SettingsService],
  exports: [SettingsService],
})
export class SettingsModule {}
