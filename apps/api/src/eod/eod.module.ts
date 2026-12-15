import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ContactAttemptInput, GenerateEodInput, ResolveEodItemInput } from '@visitflow/contracts';
import type { Response } from 'express';
import type { z } from 'zod';
import { CurrentUser, type Principal, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { OrgService } from '../org/org.service.js';
import { EodService } from './eod.service.js';

const uuid = new ParseUUIDPipe();

@Controller('eod-reports')
export class EodController {
  constructor(
    private readonly eod: EodService,
    private readonly org: OrgService,
  ) {}

  @Get()
  @RequirePermissions('eod:read')
  async list(@CurrentUser() me: Principal, @Query('locationId') locationId?: string) {
    const loc = await this.org.resolveLocation(locationId, me.homeLocationId);
    return this.eod.list(loc.id);
  }

  /** Manual run / refresh (e.g. security wants the list before the scheduled time). */
  @Post('generate')
  @RequirePermissions('eod:resolve')
  async generate(@CurrentUser() me: Principal, @Body(zod(GenerateEodInput)) b: z.infer<typeof GenerateEodInput>) {
    const loc = await this.org.getLocation(b.locationId);
    const { id } = await this.eod.generate(loc.id, this.org.businessDate(loc, b.date), me.id);
    return this.eod.get(id);
  }

  @Get(':id')
  @RequirePermissions('eod:read')
  get(@Param('id', uuid) id: string) {
    return this.eod.get(id);
  }

  @Get(':id/export')
  @RequirePermissions('eod:read')
  async export(@Param('id', uuid) id: string, @Res() res: Response) {
    const csv = await this.eod.csv(id);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="eod-${id}.csv"`);
    res.send(csv);
  }

  @Post('items/:itemId/resolve')
  @RequirePermissions('eod:resolve')
  resolve(@CurrentUser() me: Principal, @Param('itemId', uuid) itemId: string, @Body(zod(ResolveEodItemInput)) b: ResolveEodItemInput) {
    return this.eod.resolve(me, itemId, b);
  }

  @Post('items/:itemId/contact-attempts')
  @RequirePermissions('eod:resolve')
  contact(@CurrentUser() me: Principal, @Param('itemId', uuid) itemId: string, @Body(zod(ContactAttemptInput)) b: z.infer<typeof ContactAttemptInput>) {
    return this.eod.addContactAttempt(me, itemId, b.outcome, b.note);
  }
}

@Global()
@Module({ controllers: [EodController], providers: [EodService], exports: [EodService] })
export class EodModule {}
