import { Body, Controller, Get, Global, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { CandidateInput, CandidateListQuery, DuplicateQuery, MergeCandidateInput, UpdateCandidateInput } from '@visitflow/contracts';
import type { z } from 'zod';
import { CurrentUser, type Principal, RequireAnyPermission, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { CandidatesService } from './candidates.service.js';

const uuid = new ParseUUIDPipe();

@Controller('candidates')
export class CandidatesController {
  constructor(private readonly candidates: CandidatesService) {}

  @Get()
  @RequireAnyPermission('candidate:read', 'candidate:read_desk')
  list(@CurrentUser() me: Principal, @Query(zod(CandidateListQuery)) q: CandidateListQuery) {
    return this.candidates.list(me, q);
  }

  @Get('duplicates')
  @RequireAnyPermission('candidate:read', 'candidate:read_desk')
  duplicates(@CurrentUser() me: Principal, @Query(zod(DuplicateQuery)) q: z.infer<typeof DuplicateQuery>) {
    return this.candidates.duplicates(me, q.phone, q.email);
  }

  @Get(':id')
  @RequireAnyPermission('candidate:read', 'candidate:read_desk', 'candidate:read_assigned')
  get(@CurrentUser() me: Principal, @Param('id', uuid) id: string) {
    return this.candidates.get(me, id);
  }

  @Post()
  @RequirePermissions('candidate:write')
  create(@CurrentUser() me: Principal, @Body(zod(CandidateInput)) b: CandidateInput) {
    return this.candidates.createStandalone(me, b);
  }

  @Patch(':id')
  @RequirePermissions('candidate:write')
  update(@CurrentUser() me: Principal, @Param('id', uuid) id: string, @Body(zod(UpdateCandidateInput)) b: UpdateCandidateInput) {
    return this.candidates.update(me, id, b);
  }

  @Post(':id/merge')
  @RequirePermissions('candidate:merge')
  merge(@Param('id', uuid) id: string, @Body(zod(MergeCandidateInput)) b: z.infer<typeof MergeCandidateInput>) {
    return this.candidates.merge(id, b.sourceId);
  }
}

@Global()
@Module({ controllers: [CandidatesController], providers: [CandidatesService], exports: [CandidatesService] })
export class CandidatesModule {}
