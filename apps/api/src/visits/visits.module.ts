import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { BoardQuery, CheckInInput, CheckOutInput, UpdateVisitInput } from '@visitflow/contracts';
import { CurrentUser, type Principal, RequireAnyPermission, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { VisitsService } from './visits.service.js';

const uuid = new ParseUUIDPipe();

@Controller('visits')
export class VisitsController {
  constructor(private readonly visits: VisitsService) {}

  /** Live board: expected + inside + left today (+ unresolved from earlier days). */
  @Get('board')
  @RequireAnyPermission('visit:read', 'visit:read_own')
  board(@CurrentUser() me: Principal, @Query(zod(BoardQuery)) q: BoardQuery) {
    return this.visits.board(me, q);
  }

  @Get('candidate-photo/:candidateId')
  @RequireAnyPermission('candidate:read', 'candidate:read_desk', 'candidate:read_assigned')
  async photo(@Param('candidateId', uuid) candidateId: string) {
    return { mediaId: await this.visits.latestPhotoFor(candidateId) };
  }

  @Get(':id')
  @RequireAnyPermission('visit:read', 'visit:read_own')
  get(@CurrentUser() me: Principal, @Param('id', uuid) id: string) {
    return this.visits.get(me, id);
  }

  @Post()
  @RequirePermissions('visit:checkin')
  checkIn(@CurrentUser() me: Principal, @Body(zod(CheckInInput)) b: CheckInInput) {
    return this.visits.checkIn(me, b);
  }

  @Post(':id/check-out')
  @RequirePermissions('visit:checkout')
  checkOut(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(CheckOutInput)) b: CheckOutInput) {
    return this.visits.checkOut(me, id, b);
  }

  @Patch(':id')
  @RequireAnyPermission('visit:checkin', 'interview:schedule')
  update(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(UpdateVisitInput)) b: UpdateVisitInput) {
    return this.visits.update(me, id, b);
  }
}

@Global()
@Module({ controllers: [VisitsController], providers: [VisitsService], exports: [VisitsService] })
export class VisitsModule {}
