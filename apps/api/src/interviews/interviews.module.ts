import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  CancelInterviewInput,
  ConflictCheckInput,
  CreateInterviewInput,
  InterviewActionInput,
  InterviewListQuery,
  UpdateInterviewInput,
} from '@visitflow/contracts';
import type { z } from 'zod';
import { CurrentUser, type Principal, RequireAnyPermission, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { DB } from '../infra/infra.module.js';
import { InterviewsService } from './interviews.service.js';
import { Inject } from '@nestjs/common';
import type { Database } from '@visitflow/db';

const uuid = new ParseUUIDPipe();
type Action = z.infer<typeof InterviewActionInput>;
type Cancel = z.infer<typeof CancelInterviewInput>;

@Controller('interviews')
export class InterviewsController {
  constructor(
    private readonly interviews: InterviewsService,
    @Inject(DB) private readonly db: Database,
  ) {}

  @Get()
  @RequireAnyPermission('interview:read', 'interview:read_own', 'interview:read_desk')
  list(@CurrentUser() me: Principal, @Query(zod(InterviewListQuery)) q: InterviewListQuery) {
    return this.interviews.list(me, q);
  }

  @Get('interviewers')
  @RequirePermissions('interview:schedule')
  interviewers() {
    return this.interviews.interviewers();
  }

  @Post('conflicts')
  @RequirePermissions('interview:schedule')
  conflicts(@Body(zod(ConflictCheckInput)) b: ConflictCheckInput) {
    return this.interviews.conflicts(this.db, b);
  }

  @Get(':id')
  @RequireAnyPermission('interview:read', 'interview:read_own', 'interview:read_desk')
  get(@CurrentUser() me: Principal, @Param('id', uuid) id: string) {
    return this.interviews.get(me, id);
  }

  @Get(':id/history')
  @RequireAnyPermission('interview:read', 'interview:read_own')
  history(@CurrentUser() me: Principal, @Param('id', uuid) id: string) {
    return this.interviews.history(me, id);
  }

  @Post()
  @RequirePermissions('interview:schedule')
  create(@CurrentUser() me: Principal, @Body(zod(CreateInterviewInput)) b: CreateInterviewInput) {
    return this.interviews.create(me, b);
  }

  @Patch(':id')
  @RequirePermissions('interview:schedule')
  update(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(UpdateInterviewInput)) b: UpdateInterviewInput) {
    return this.interviews.update(me, id, b);
  }

  @Post(':id/cancel')
  @RequirePermissions('interview:schedule')
  cancel(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(CancelInterviewInput)) b: Cancel) {
    return this.interviews.cancel(me, id, b.version, b.reason);
  }

  @Post(':id/no-show')
  @RequirePermissions('interview:schedule')
  noShow(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(InterviewActionInput)) b: Action) {
    return this.interviews.markNoShow(me, id, b.version);
  }

  /** Row-level check (own vs any) happens in the service. */
  @Post(':id/start')
  @RequireAnyPermission('interview:progress_own', 'interview:progress_any')
  start(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(InterviewActionInput)) b: Action) {
    return this.interviews.start(me, id, b.version);
  }

  @Post(':id/complete')
  @RequireAnyPermission('interview:progress_own', 'interview:progress_any')
  complete(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(InterviewActionInput)) b: Action) {
    return this.interviews.complete(me, id, b.version);
  }
}

@Global()
@Module({ controllers: [InterviewsController], providers: [InterviewsService], exports: [InterviewsService] })
export class InterviewsModule {}
