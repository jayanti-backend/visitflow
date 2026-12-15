import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Conflict, ConflictCheckInput, CreateInterviewInput, Interview, InterviewListQuery, UpdateInterviewInput } from '@visitflow/contracts';
import {
  type Database,
  type DbOrTx,
  candidates,
  interviewHistory,
  interviewPanelists,
  interviews,
  positions,
  roles,
  rooms,
  userRoles,
  users,
  visitInterviews,
  visits,
} from '@visitflow/db';
import { type InterviewAction, SLOT_HOLDING_STATUSES, dayRange, localDate, nextInterviewStatus } from '@visitflow/domain';
import { and, asc, desc, eq, gt, gte, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { maskPhone } from '../candidates/candidates.service.js';
import { AppError, Conflict as ConflictErr, NotFound, StaleVersion, Unprocessable } from '../common/errors.js';
import { emitEvent } from '../common/outbox.js';
import { DB } from '../infra/infra.module.js';
import { OrgService } from '../org/org.service.js';
import { type InterviewRow, PresenceService } from '../presence/presence.service.js';
import { SettingsService } from '../settings/settings.service.js';

type Scope = 'all' | 'own' | 'desk';

function scopeOf(me: Principal): Scope | null {
  if (me.permissions.has('interview:read')) return 'all';
  if (me.permissions.has('interview:read_own')) return 'own';
  if (me.permissions.has('interview:read_desk')) return 'desk';
  return null;
}

const forbidden = () => new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'You do not have access to this interview');

@Injectable()
export class InterviewsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly presence: PresenceService,
    private readonly settings: SettingsService,
    private readonly org: OrgService,
  ) {}

  // ---------------------------------------------------------------- reads

  async list(me: Principal, q: InterviewListQuery): Promise<Interview[]> {
    const scope = scopeOf(me);
    if (!scope) throw forbidden();
    const location = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const where: SQL[] = [];
    if (q.date) {
      const r = dayRange(q.date, location.timezone);
      where.push(gte(interviews.scheduledStart, r.start), lt(interviews.scheduledStart, r.end));
    } else {
      if (q.from) where.push(gte(interviews.scheduledStart, new Date(q.from)));
      if (q.to) where.push(lt(interviews.scheduledStart, new Date(q.to)));
      if (!q.from && !q.to && !q.candidateId) {
        const r = dayRange(localDate(new Date(), location.timezone), location.timezone);
        where.push(gte(interviews.scheduledStart, r.start), lt(interviews.scheduledStart, r.end));
      }
    }
    if (!q.candidateId) where.push(eq(interviews.locationId, location.id));
    if (q.candidateId) where.push(eq(interviews.candidateId, q.candidateId));
    if (q.roomId) where.push(eq(interviews.roomId, q.roomId));
    if (q.status) where.push(eq(interviews.status, q.status));
    const interviewer = scope === 'own' || q.mine ? me.id : q.interviewerId;
    if (interviewer) {
      where.push(inArray(interviews.id, this.db.select({ id: interviewPanelists.interviewId }).from(interviewPanelists).where(eq(interviewPanelists.userId, interviewer))));
    }
    if (scope === 'desk') {
      const r = dayRange(localDate(new Date(), location.timezone), location.timezone);
      where.push(eq(interviews.mode, 'IN_PERSON'), gte(interviews.scheduledStart, r.start), lt(interviews.scheduledStart, r.end));
    }
    const rows = await this.db
      .select()
      .from(interviews)
      .where(and(...where))
      .orderBy(asc(interviews.scheduledStart))
      .limit(500);
    return this.hydrate(rows, scope, location.timezone);
  }

  async get(me: Principal, id: string): Promise<Interview> {
    const scope = scopeOf(me);
    if (!scope) throw forbidden();
    const row = await this.find(this.db, id);
    if (scope === 'own' && !(await this.isPanelist(this.db, id, me.id))) throw forbidden();
    const location = await this.org.getLocation(row.locationId);
    const [dto] = await this.hydrate([row], scope, location.timezone);
    return dto!;
  }

  async history(me: Principal, id: string) {
    await this.get(me, id);
    const rows = await this.db
      .select({ h: interviewHistory, actorName: users.name })
      .from(interviewHistory)
      .leftJoin(users, eq(users.id, interviewHistory.actorId))
      .where(eq(interviewHistory.interviewId, id))
      .orderBy(desc(interviewHistory.at));
    return rows.map(({ h, actorName }) => ({ id: h.id, changeType: h.changeType, before: h.before, after: h.after, reason: h.reason, actorName, at: h.at.toISOString() }));
  }

  private async hydrate(rows: InterviewRow[], scope: Scope, timezone: string): Promise<Interview[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((r) => r.id);
    const candIds = [...new Set(rows.map((r) => r.candidateId))];
    const cands = await this.db.select().from(candidates).where(inArray(candidates.id, candIds));
    const posIds = [...new Set(rows.map((r) => r.positionId).filter((x): x is string => !!x))];
    const poss = posIds.length ? await this.db.select().from(positions).where(inArray(positions.id, posIds)) : [];
    const { panel, roomById } = await this.presence.decorations(ids);
    const settings = await this.settings.get(rows[0]!.locationId);

    // Arrival state per (candidate, local day).
    const states = new Map<string, Awaited<ReturnType<PresenceService['dayStates']>>>();
    const byDay = new Map<string, Set<string>>();
    for (const r of rows) {
      const d = localDate(r.scheduledStart, timezone);
      byDay.set(d, (byDay.get(d) ?? new Set()).add(r.candidateId));
    }
    for (const [d, set] of byDay) states.set(d, await this.presence.dayStates([...set], dayRange(d, timezone), settings));

    const now = new Date();
    return rows.map((r) => {
      const c = cands.find((x) => x.id === r.candidateId)!;
      const p = poss.find((x) => x.id === r.positionId);
      const st = states.get(localDate(r.scheduledStart, timezone))?.get(r.candidateId);
      return {
        id: r.id,
        candidate: { id: c.id, fullName: c.fullName, phone: scope === 'own' ? maskPhone(c.phone) : c.phone, email: scope === 'desk' ? null : c.email },
        position: p ? { id: p.id, title: p.title } : null,
        locationId: r.locationId,
        room: r.roomId ? (roomById.get(r.roomId) ?? null) : null,
        roundNo: r.roundNo,
        roundType: r.roundType,
        mode: r.mode,
        topics: scope === 'desk' ? [] : r.topics,
        meetingLink: scope === 'desk' ? null : r.meetingLink,
        notes: scope === 'desk' ? null : r.notes,
        scheduledStart: r.scheduledStart.toISOString(),
        scheduledEnd: r.scheduledEnd.toISOString(),
        status: r.status,
        actualStart: r.actualStart?.toISOString() ?? null,
        actualEnd: r.actualEnd?.toISOString() ?? null,
        cancelReason: r.cancelReason,
        panelists: panel.get(r.id) ?? [],
        ownerId: r.ownerId,
        arrival: {
          visitId: st?.visit?.id ?? null,
          activity: r.mode === 'VIRTUAL' ? null : (st?.activity ?? null),
          checkedInAt: st?.visit?.checkedInAt.toISOString() ?? null,
          photoMediaId: st?.visit?.photoMediaId ?? null,
        },
        overrun: this.presence.overrun(r, now),
        version: r.version,
      };
    });
  }

  // ------------------------------------------------------------ conflicts

  async conflicts(tx: DbOrTx, input: ConflictCheckInput): Promise<Conflict[]> {
    const start = new Date(input.scheduledStart);
    const end = new Date(input.scheduledEnd);
    const overlap = and(
      inArray(interviews.status, [...SLOT_HOLDING_STATUSES]),
      lt(interviews.scheduledStart, end),
      gt(interviews.scheduledEnd, start),
      input.excludeInterviewId ? ne(interviews.id, input.excludeInterviewId) : undefined,
    );
    const out: Conflict[] = [];
    const push = (kind: Conflict['kind'], r: InterviewRow, label: string) =>
      out.push({ kind, interviewId: r.id, label, scheduledStart: r.scheduledStart.toISOString(), scheduledEnd: r.scheduledEnd.toISOString() });

    if (input.roomId) {
      const rs = await tx.select().from(interviews).where(and(overlap, eq(interviews.roomId, input.roomId)));
      for (const r of rs) push('ROOM', r, 'Room is already booked');
    }
    if (input.panelistIds.length) {
      const rs = await tx
        .select({ i: interviews, name: users.name })
        .from(interviews)
        .innerJoin(interviewPanelists, eq(interviewPanelists.interviewId, interviews.id))
        .innerJoin(users, eq(users.id, interviewPanelists.userId))
        .where(and(overlap, inArray(interviewPanelists.userId, input.panelistIds)));
      for (const { i, name } of rs) push('INTERVIEWER', i, `${name} has another interview`);
    }
    if (input.candidateId) {
      const rs = await tx.select().from(interviews).where(and(overlap, eq(interviews.candidateId, input.candidateId)));
      for (const r of rs) push('CANDIDATE', r, 'Candidate has another interview');
    }
    return out;
  }

  private async assertNoBlockingConflicts(tx: DbOrTx, input: ConflictCheckInput, allow: boolean) {
    const found = await this.conflicts(tx, input);
    const blocking = found.filter((c) => c.kind === 'ROOM' || !allow);
    if (blocking.length) throw ConflictErr('SCHEDULE_CONFLICT', blocking[0]!.label, { conflicts: found });
  }

  private async assertPanelists(tx: DbOrTx, ids: string[]) {
    const rows = await tx
      .select({ id: users.id })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(inArray(users.id, ids), eq(users.status, 'ACTIVE'), eq(roles.code, 'INTERVIEWER')));
    const ok = new Set(rows.map((r) => r.id));
    const bad = ids.filter((i) => !ok.has(i));
    if (bad.length) throw Unprocessable('INVALID_INTERVIEWER', 'Every panelist must be an active user with the Interviewer role', { userIds: bad });
  }

  private async assertRoom(tx: DbOrTx, roomId: string | null | undefined, locationId: string) {
    if (!roomId) return;
    const [r] = await tx.select().from(rooms).where(eq(rooms.id, roomId));
    if (!r || !r.isActive) throw Unprocessable('INVALID_ROOM', 'Room is not available');
    if (r.locationId !== locationId) throw Unprocessable('INVALID_ROOM', 'Room belongs to another location');
  }

  // --------------------------------------------------------------- writes

  async create(me: Principal, input: CreateInterviewInput): Promise<Interview> {
    const panelistIds = [...new Set(input.panelistIds)];
    const roomId = input.mode === 'VIRTUAL' ? null : (input.roomId ?? null);
    const id = await this.db.transaction(async (tx) => {
      const [cand] = await tx.select().from(candidates).where(eq(candidates.id, input.candidateId));
      if (!cand || cand.deletedAt) throw NotFound('Candidate');
      await this.assertPanelists(tx, panelistIds);
      await this.assertRoom(tx, roomId, input.locationId);
      await this.assertNoBlockingConflicts(
        tx,
        { candidateId: input.candidateId, roomId, panelistIds, scheduledStart: input.scheduledStart, scheduledEnd: input.scheduledEnd },
        input.allowConflicts,
      );
      const [row] = await tx
        .insert(interviews)
        .values({
          candidateId: input.candidateId,
          positionId: input.positionId ?? null,
          locationId: input.locationId,
          roomId,
          roundNo: input.roundNo,
          roundType: input.roundType,
          mode: input.mode,
          topics: input.topics,
          meetingLink: input.meetingLink ?? null,
          notes: input.notes ?? null,
          scheduledStart: new Date(input.scheduledStart),
          scheduledEnd: new Date(input.scheduledEnd),
          ownerId: input.ownerId ?? me.id,
          createdBy: me.id,
        })
        .returning();
      const lead = input.leadPanelistId && panelistIds.includes(input.leadPanelistId) ? input.leadPanelistId : panelistIds[0];
      await tx.insert(interviewPanelists).values(panelistIds.map((userId) => ({ interviewId: row!.id, userId, isLead: userId === lead })));
      await tx.insert(interviewHistory).values({ interviewId: row!.id, changeType: 'CREATED', after: snapshot(row!, panelistIds), actorId: me.id });
      await this.audit.record(tx, { action: 'interview.create', entityType: 'interview', entityId: row!.id, after: snapshot(row!, panelistIds) });
      await emitEvent(tx, 'interview.scheduled', { type: 'interview', id: row!.id }, { interviewId: row!.id, panelistIds });
      return row!.id;
    });
    return this.get(me, id);
  }

  async update(me: Principal, id: string, input: UpdateInterviewInput): Promise<Interview> {
    await this.db.transaction(async (tx) => {
      const before = await this.lock(tx, id);
      nextInterviewStatus(before.status, 'reschedule');
      if (before.version !== input.version) throw StaleVersion();
      const beforePanel = await this.panelistIds(tx, id);

      const mode = input.mode ?? before.mode;
      const locationId = input.locationId ?? before.locationId;
      const roomId = mode === 'VIRTUAL' ? null : input.roomId !== undefined ? input.roomId : before.roomId;
      if (mode === 'IN_PERSON' && !roomId) throw Unprocessable('ROOM_REQUIRED', 'In-person interviews need a room');
      const start = input.scheduledStart ? new Date(input.scheduledStart) : before.scheduledStart;
      const end = input.scheduledEnd ? new Date(input.scheduledEnd) : before.scheduledEnd;
      if (end <= start) throw Unprocessable('INVALID_TIME', 'End must be after start');
      const panelistIds = input.panelistIds ? [...new Set(input.panelistIds)] : beforePanel;

      if (input.panelistIds) await this.assertPanelists(tx, panelistIds);
      await this.assertRoom(tx, roomId, locationId);
      await this.assertNoBlockingConflicts(
        tx,
        { excludeInterviewId: id, candidateId: before.candidateId, roomId, panelistIds, scheduledStart: start.toISOString(), scheduledEnd: end.toISOString() },
        input.allowConflicts,
      );

      const [after] = await tx
        .update(interviews)
        .set({
          positionId: input.positionId !== undefined ? input.positionId : before.positionId,
          locationId,
          roomId,
          mode,
          roundNo: input.roundNo ?? before.roundNo,
          roundType: input.roundType ?? before.roundType,
          topics: input.topics ?? before.topics,
          meetingLink: input.meetingLink !== undefined ? input.meetingLink : before.meetingLink,
          notes: input.notes !== undefined ? input.notes : before.notes,
          ownerId: input.ownerId !== undefined ? input.ownerId : before.ownerId,
          scheduledStart: start,
          scheduledEnd: end,
          version: sql`${interviews.version} + 1`,
        })
        .where(and(eq(interviews.id, id), eq(interviews.version, input.version)))
        .returning();
      if (!after) throw StaleVersion();

      if (input.panelistIds) {
        await tx.delete(interviewPanelists).where(eq(interviewPanelists.interviewId, id));
        const lead = input.leadPanelistId && panelistIds.includes(input.leadPanelistId) ? input.leadPanelistId : panelistIds[0];
        await tx.insert(interviewPanelists).values(panelistIds.map((userId) => ({ interviewId: id, userId, isLead: userId === lead })));
      }

      const changes: string[] = [];
      if (+start !== +before.scheduledStart || +end !== +before.scheduledEnd) changes.push('RESCHEDULED');
      if (roomId !== before.roomId) changes.push('ROOM_CHANGED');
      if (input.panelistIds && [...panelistIds].sort().join() !== [...beforePanel].sort().join()) changes.push('REASSIGNED');
      if (!changes.length) changes.push('UPDATED');

      const b = snapshot(before, beforePanel);
      const a = snapshot(after, panelistIds);
      await tx.insert(interviewHistory).values({ interviewId: id, changeType: changes.join(','), before: b, after: a, reason: input.reason ?? null, actorId: me.id });
      await this.audit.record(tx, { action: 'interview.update', entityType: 'interview', entityId: id, before: b, after: a });
      await emitEvent(tx, 'interview.changed', { type: 'interview', id }, { interviewId: id, changes, before: b, after: a, reason: input.reason ?? null });
    });
    return this.get(me, id);
  }

  async cancel(me: Principal, id: string, version: number, reason: string): Promise<Interview> {
    await this.transition(me, id, version, 'cancel', { cancelReason: reason }, reason);
    return this.get(me, id);
  }

  async markNoShow(me: Principal, id: string, version: number): Promise<Interview> {
    const [linked] = await this.db.select().from(visitInterviews).where(eq(visitInterviews.interviewId, id));
    if (linked) throw ConflictErr('CANDIDATE_ARRIVED', 'The candidate checked in for this interview');
    await this.transition(me, id, version, 'no_show', {});
    return this.get(me, id);
  }

  async start(me: Principal, id: string, version: number): Promise<Interview> {
    await this.assertCanProgress(me, id);
    await this.db.transaction(async (tx) => {
      const row = await this.lock(tx, id);
      if (row.mode === 'IN_PERSON') {
        // Candidate must be on the premises; link the interview to their visit if security didn't.
        const [inside] = await tx
          .select()
          .from(visits)
          .where(and(eq(visits.candidateId, row.candidateId), eq(visits.presence, 'INSIDE')));
        if (!inside) throw ConflictErr('CANDIDATE_NOT_CHECKED_IN', 'The candidate has not been checked in at the security desk yet');
        await tx.insert(visitInterviews).values({ visitId: inside.id, interviewId: id }).onConflictDoNothing();
      }
      await this.transitionTx(tx, me, row, version, 'start', { actualStart: new Date() });
    });
    return this.get(me, id);
  }

  async complete(me: Principal, id: string, version: number): Promise<Interview> {
    await this.assertCanProgress(me, id);
    await this.transition(me, id, version, 'complete', { actualEnd: new Date() });
    return this.get(me, id);
  }

  private async assertCanProgress(me: Principal, id: string) {
    if (me.permissions.has('interview:progress_any')) return;
    if (me.permissions.has('interview:progress_own') && (await this.isPanelist(this.db, id, me.id))) return;
    throw forbidden();
  }

  private async transition(me: Principal, id: string, version: number, action: InterviewAction, patch: Partial<InterviewRow>, reason?: string) {
    await this.db.transaction(async (tx) => {
      const row = await this.lock(tx, id);
      await this.transitionTx(tx, me, row, version, action, patch, reason);
    });
  }

  private async transitionTx(tx: DbOrTx, me: Principal, row: InterviewRow, version: number, action: InterviewAction, patch: Partial<InterviewRow>, reason?: string) {
    if (row.version !== version) throw StaleVersion();
    const status = nextInterviewStatus(row.status, action);
    await tx
      .update(interviews)
      .set({ ...patch, status, version: sql`${interviews.version} + 1` })
      .where(eq(interviews.id, row.id));
    await tx.insert(interviewHistory).values({ interviewId: row.id, changeType: status, before: { status: row.status }, after: { status }, reason: reason ?? null, actorId: me.id });
    await this.audit.record(tx, { action: `interview.${action}`, entityType: 'interview', entityId: row.id, before: { status: row.status }, after: { status, reason } });
    const evt = action === 'cancel' ? 'interview.cancelled' : action === 'start' ? 'interview.started' : action === 'complete' ? 'interview.completed' : 'interview.changed';
    await emitEvent(tx, evt, { type: 'interview', id: row.id }, { interviewId: row.id, status, reason: reason ?? null });
  }

  // --------------------------------------------------------------- helpers

  async find(tx: DbOrTx, id: string): Promise<InterviewRow> {
    const [row] = await tx.select().from(interviews).where(eq(interviews.id, id));
    if (!row) throw NotFound('Interview');
    return row;
  }

  private async lock(tx: DbOrTx, id: string): Promise<InterviewRow> {
    const [row] = await tx.select().from(interviews).where(eq(interviews.id, id)).for('update');
    if (!row) throw NotFound('Interview');
    return row;
  }

  private async isPanelist(tx: DbOrTx, interviewId: string, userId: string) {
    const [p] = await tx
      .select()
      .from(interviewPanelists)
      .where(and(eq(interviewPanelists.interviewId, interviewId), eq(interviewPanelists.userId, userId)));
    return !!p;
  }

  private async panelistIds(tx: DbOrTx, interviewId: string) {
    const rows = await tx.select({ id: interviewPanelists.userId }).from(interviewPanelists).where(eq(interviewPanelists.interviewId, interviewId));
    return rows.map((r) => r.id);
  }

  /** Active interviewers for pickers. */
  async interviewers() {
    return this.db
      .selectDistinct({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(and(eq(users.status, 'ACTIVE'), eq(roles.code, 'INTERVIEWER')))
      .orderBy(asc(users.name));
  }
}

function snapshot(r: InterviewRow, panelistIds: string[]) {
  return {
    scheduledStart: r.scheduledStart.toISOString(),
    scheduledEnd: r.scheduledEnd.toISOString(),
    roomId: r.roomId,
    mode: r.mode,
    status: r.status,
    topics: r.topics,
    panelistIds: [...panelistIds].sort(),
  };
}
