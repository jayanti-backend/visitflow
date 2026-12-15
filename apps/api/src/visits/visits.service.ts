import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { BoardEntry, BoardQuery, CheckInInput, CheckOutInput, UpdateVisitInput, VisitDetail } from '@visitflow/contracts';
import {
  type Database,
  type DbOrTx,
  candidates,
  consents,
  interviewHistory,
  interviewPanelists,
  interviews,
  mediaFiles,
  users,
  visitInterviews,
  visits,
} from '@visitflow/db';
import { type ActivityStatus, dayRange, localDate, nextInterviewStatus, validateCheckinTime, validateCheckout } from '@visitflow/domain';
import { and, eq, gte, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import { AppError, Conflict, NotFound, StaleVersion, Unprocessable } from '../common/errors.js';
import { emitEvent } from '../common/outbox.js';
import { DB } from '../infra/infra.module.js';
import { OrgService } from '../org/org.service.js';
import { PresenceService, type VisitRow } from '../presence/presence.service.js';
import { SettingsService } from '../settings/settings.service.js';

const ACTIVE_INTERVIEW = ['SCHEDULED', 'IN_PROGRESS'] as const;

/** Board ordering: what needs security's attention first. */
const ACTIVITY_ORDER: Record<ActivityStatus, number> = {
  OVERDUE: 0,
  AWAITING_CHECKOUT: 1,
  LATE: 2,
  WAITING: 3,
  INTERVIEWING: 4,
  EXPECTED: 5,
  LEFT: 6,
};

@Injectable()
export class VisitsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly candidates: CandidatesService,
    private readonly presence: PresenceService,
    private readonly settings: SettingsService,
    private readonly org: OrgService,
  ) {}

  // ------------------------------------------------------------------ board

  async board(me: Principal, q: BoardQuery): Promise<BoardEntry[]> {
    const location = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const date = this.org.businessDate(location, q.date);
    const day = dayRange(date, location.timezone);
    const settings = await this.settings.get(location.id);

    const scheduled = await this.db
      .selectDistinct({ id: interviews.candidateId })
      .from(interviews)
      .where(and(eq(interviews.locationId, location.id), eq(interviews.mode, 'IN_PERSON'), gte(interviews.scheduledStart, day.start), lt(interviews.scheduledStart, day.end)));
    const visited = await this.db
      .selectDistinct({ id: visits.candidateId })
      .from(visits)
      .where(and(eq(visits.locationId, location.id), or(eq(visits.presence, 'INSIDE'), and(gte(visits.checkedInAt, day.start), lt(visits.checkedInAt, day.end)))));
    let ids = [...new Set([...scheduled, ...visited].map((r) => r.id))];

    // Interviewers only see their own candidates.
    if (!me.permissions.has('visit:read')) {
      const mine = await this.db
        .selectDistinct({ id: interviews.candidateId })
        .from(interviews)
        .innerJoin(interviewPanelists, eq(interviewPanelists.interviewId, interviews.id))
        .where(and(eq(interviewPanelists.userId, me.id), gte(interviews.scheduledStart, day.start), lt(interviews.scheduledStart, day.end)));
      const set = new Set(mine.map((r) => r.id));
      ids = ids.filter((id) => set.has(id));
    }
    if (ids.length === 0) return [];

    const states = await this.presence.dayStates(ids, day, settings);
    const cands = await this.db.select().from(candidates).where(inArray(candidates.id, ids));
    const allIv = [...states.values()].flatMap((s) => s.interviews.map((i) => i.id));
    const { panel, roomById } = await this.presence.decorations(allIv);
    const now = new Date();

    const entries: BoardEntry[] = [];
    for (const c of cands) {
      const s = states.get(c.id)!;
      if (!s.visit && !s.activity) continue; // only virtual / cancelled interviews: not expected on site
      entries.push({
        candidate: { id: c.id, fullName: c.fullName, phone: c.phone, email: c.email },
        visit: s.visit
          ? {
              id: s.visit.id,
              presence: s.visit.presence,
              checkedInAt: s.visit.checkedInAt.toISOString(),
              checkedOutAt: s.visit.checkedOutAt?.toISOString() ?? null,
              checkoutMethod: s.visit.checkoutMethod,
              badgeNo: s.visit.badgeNo,
              hasPhoto: !!s.visit.photoMediaId,
              photoMediaId: s.visit.photoMediaId,
              isUnscheduled: s.visit.isUnscheduled,
              carriedOver: s.carriedOver,
              version: s.visit.version,
            }
          : null,
        activity: s.activity,
        interviews: s.interviews
          .filter((i) => i.mode === 'IN_PERSON')
          .map((i) => ({
            id: i.id,
            status: i.status,
            mode: i.mode,
            scheduledStart: i.scheduledStart.toISOString(),
            scheduledEnd: i.scheduledEnd.toISOString(),
            roomName: i.roomId ? (roomById.get(i.roomId)?.name ?? null) : null,
            roundType: i.roundType,
            panelists: (panel.get(i.id) ?? []).map((p) => p.name),
            overrun: this.presence.overrun(i, now),
          })),
      });
    }
    const firstStart = (e: BoardEntry) => e.interviews[0]?.scheduledStart ?? e.visit?.checkedInAt ?? '';
    return entries.sort(
      (a, b) => (ACTIVITY_ORDER[a.activity ?? 'LEFT'] ?? 9) - (ACTIVITY_ORDER[b.activity ?? 'LEFT'] ?? 9) || firstStart(a).localeCompare(firstStart(b)),
    );
  }

  // ---------------------------------------------------------------- detail

  async get(me: Principal, id: string): Promise<VisitDetail> {
    const inBy = alias(users, 'in_by');
    const outBy = alias(users, 'out_by');
    const [row] = await this.db
      .select({ v: visits, name: candidates.fullName, inBy: inBy.name, outBy: outBy.name })
      .from(visits)
      .innerJoin(candidates, eq(candidates.id, visits.candidateId))
      .leftJoin(inBy, eq(inBy.id, visits.checkedInBy))
      .leftJoin(outBy, eq(outBy.id, visits.checkedOutBy))
      .where(eq(visits.id, id));
    if (!row) throw NotFound('Visit');
    if (!me.permissions.has('visit:read')) await this.candidates.assertCanView(me, row.v.candidateId);
    const v = row.v;
    return {
      id: v.id,
      candidateId: v.candidateId,
      candidateName: row.name,
      presence: v.presence,
      checkedInAt: v.checkedInAt.toISOString(),
      checkedInByName: row.inBy,
      checkinBackfillReason: v.checkinBackfillReason,
      checkedOutAt: v.checkedOutAt?.toISOString() ?? null,
      checkedOutByName: row.outBy,
      checkoutMethod: v.checkoutMethod,
      checkoutReason: v.checkoutReason,
      isUnscheduled: v.isUnscheduled,
      badgeNo: v.badgeNo,
      hasPhoto: !!v.photoMediaId,
      photoMediaId: v.photoMediaId,
      photoSkipReason: v.photoSkipReason,
      idProofType: v.idProofType,
      idProofLast4: v.idProofLast4,
      notes: v.notes,
      version: v.version,
      interviewIds: await this.presence.linkedInterviewIds(v.id),
    };
  }

  /** Visits for a candidate, used to show the photo on interview cards. */
  async latestPhotoFor(candidateId: string): Promise<string | null> {
    const [v] = await this.db
      .select({ m: visits.photoMediaId })
      .from(visits)
      .innerJoin(mediaFiles, eq(mediaFiles.id, visits.photoMediaId))
      .where(and(eq(visits.candidateId, candidateId), isNull(mediaFiles.deletedAt)))
      .orderBy(sql`${visits.checkedInAt} desc`)
      .limit(1);
    return v?.m ?? null;
  }

  // --------------------------------------------------------------- check-in

  async checkIn(me: Principal, input: CheckInInput): Promise<VisitDetail> {
    const location = await this.org.getLocation(input.locationId);
    const settings = await this.settings.get(location.id);
    const now = new Date();
    const { entryTime, backfilled } = validateCheckinTime({
      entryTime: input.entryTime ? new Date(input.entryTime) : undefined,
      reason: input.backfillReason ?? undefined,
      now,
    });
    const day = dayRange(localDate(entryTime, location.timezone), location.timezone);

    const visitId = await this.db.transaction(async (tx) => {
      const cand = input.candidateId ? await this.candidates.find(tx, input.candidateId) : await this.candidates.create(tx, me, input.newCandidate!);

      const [inside] = await tx
        .select({ id: visits.id })
        .from(visits)
        .where(and(eq(visits.candidateId, cand.id), eq(visits.presence, 'INSIDE')));
      if (inside) throw Conflict('ALREADY_INSIDE', `${cand.fullName} is already checked in`, { visitId: inside.id });

      if (input.photoMediaId) await this.assertPhotoUsable(tx, input.photoMediaId);

      const ivIds = input.interviewIds.length
        ? await this.validateInterviews(tx, input.interviewIds, cand.id, location.id, day)
        : await this.todaysInterviews(tx, cand.id, location.id, day);

      const [prev] = await tx
        .select({ id: visits.id })
        .from(visits)
        .where(and(eq(visits.candidateId, cand.id), gte(visits.checkedInAt, day.start)))
        .orderBy(sql`${visits.checkedInAt} desc`)
        .limit(1);

      const [v] = await tx
        .insert(visits)
        .values({
          candidateId: cand.id,
          locationId: location.id,
          presence: 'INSIDE',
          checkedInAt: entryTime,
          checkedInBy: me.id,
          checkinBackfillReason: backfilled ? input.backfillReason! : null,
          isUnscheduled: ivIds.length === 0,
          badgeNo: input.badgeNo ?? null,
          photoMediaId: input.photoMediaId ?? null,
          photoSkipReason: input.photoMediaId ? null : (input.photoSkipReason ?? null),
          idProofType: input.idProofType ?? null,
          idProofLast4: input.idProofLast4?.toUpperCase() ?? null,
          previousVisitId: prev?.id ?? null,
          notes: input.notes ?? null,
        })
        .returning();
      if (ivIds.length) await tx.insert(visitInterviews).values(ivIds.map((interviewId) => ({ visitId: v!.id, interviewId })));
      if (input.photoMediaId) {
        await tx.insert(consents).values({ candidateId: cand.id, visitId: v!.id, noticeVersion: settings.consentNoticeVersion, capturedBy: me.id });
      }
      await this.audit.record(tx, {
        action: 'visit.check_in',
        entityType: 'visit',
        entityId: v!.id,
        after: { candidateId: cand.id, interviewIds: ivIds, backfilled, photo: !!input.photoMediaId, photoSkipReason: input.photoSkipReason ?? null },
      });
      await emitEvent(tx, 'visit.checked_in', { type: 'visit', id: v!.id }, { visitId: v!.id, candidateId: cand.id, interviewIds: ivIds, unscheduled: ivIds.length === 0, locationId: location.id });
      return v!.id;
    });
    return this.get(me, visitId);
  }

  private async assertPhotoUsable(tx: DbOrTx, mediaId: string) {
    const [m] = await tx.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt)));
    if (!m) throw Unprocessable('INVALID_PHOTO', 'Photo not found; capture it again');
    const [used] = await tx.select({ id: visits.id }).from(visits).where(eq(visits.photoMediaId, mediaId));
    if (used) throw Unprocessable('INVALID_PHOTO', 'Photo already used for another check-in');
  }

  private async validateInterviews(tx: DbOrTx, ids: string[], candidateId: string, locationId: string, day: { start: Date; end: Date }) {
    const unique = [...new Set(ids)];
    const rows = await tx.select().from(interviews).where(inArray(interviews.id, unique));
    const linked = await tx.select().from(visitInterviews).where(inArray(visitInterviews.interviewId, unique));
    for (const id of unique) {
      const i = rows.find((r) => r.id === id);
      const bad = (msg: string) => Unprocessable('INVALID_INTERVIEW', msg, { interviewId: id });
      if (!i) throw bad('Interview not found');
      if (i.candidateId !== candidateId) throw bad('Interview belongs to another candidate');
      if (i.locationId !== locationId) throw bad('Interview is at another location');
      if (i.mode !== 'IN_PERSON') throw bad('Virtual interviews do not need check-in');
      if (!(ACTIVE_INTERVIEW as readonly string[]).includes(i.status)) throw bad(`Interview is ${i.status.toLowerCase().replace('_', ' ')}`);
      if (i.scheduledStart < day.start || i.scheduledStart >= day.end) throw bad('Interview is not scheduled for today');
      if (linked.some((l) => l.interviewId === id)) throw bad('Interview is already linked to another visit');
    }
    return unique;
  }

  /** When security doesn't pick interviews explicitly, link all of today's active in-person ones. */
  private async todaysInterviews(tx: DbOrTx, candidateId: string, locationId: string, day: { start: Date; end: Date }) {
    const rows = await tx
      .select({ id: interviews.id })
      .from(interviews)
      .leftJoin(visitInterviews, eq(visitInterviews.interviewId, interviews.id))
      .where(
        and(
          eq(interviews.candidateId, candidateId),
          eq(interviews.locationId, locationId),
          eq(interviews.mode, 'IN_PERSON'),
          inArray(interviews.status, [...ACTIVE_INTERVIEW]),
          gte(interviews.scheduledStart, day.start),
          lt(interviews.scheduledStart, day.end),
          isNull(visitInterviews.visitId),
        ),
      );
    return rows.map((r) => r.id);
  }

  // -------------------------------------------------------------- check-out

  /** Always a human action. The domain rule rejects system actors; there is no code path that auto-checks-out. */
  async checkOut(me: Principal, id: string, input: CheckOutInput): Promise<VisitDetail> {
    await this.db.transaction((tx) => this.checkOutTx(tx, me, id, input));
    return this.get(me, id);
  }

  async checkOutTx(tx: DbOrTx, me: Principal, id: string, input: CheckOutInput): Promise<VisitRow> {
    const [v] = await tx.select().from(visits).where(eq(visits.id, id)).for('update');
    if (!v) throw NotFound('Visit');
    if (v.version !== input.version) throw StaleVersion();
    const exit = validateCheckout({
      presence: v.presence,
      actor: { kind: 'user', userId: me.id },
      method: input.method,
      checkedInAt: v.checkedInAt,
      exitTime: input.exitTime ? new Date(input.exitTime) : undefined,
      reason: input.reason ?? undefined,
      now: new Date(),
    });
    const [after] = await tx
      .update(visits)
      .set({
        presence: 'CHECKED_OUT',
        checkedOutAt: exit,
        checkedOutBy: me.id,
        checkoutMethod: input.method,
        checkoutReason: input.reason ?? null,
        version: sql`${visits.version} + 1`,
      })
      .where(eq(visits.id, id))
      .returning();

    // Interviews the candidate never finished: mark CANDIDATE_LEFT (keeps the record honest).
    const open = await tx
      .select({ i: interviews })
      .from(visitInterviews)
      .innerJoin(interviews, eq(interviews.id, visitInterviews.interviewId))
      .where(and(eq(visitInterviews.visitId, id), inArray(interviews.status, [...ACTIVE_INTERVIEW])));
    for (const { i } of open) {
      const status = nextInterviewStatus(i.status, 'candidate_left');
      await tx.update(interviews).set({ status, version: sql`${interviews.version} + 1` }).where(eq(interviews.id, i.id));
      await tx.insert(interviewHistory).values({ interviewId: i.id, changeType: status, before: { status: i.status }, after: { status }, reason: 'Candidate checked out', actorId: me.id });
    }

    await this.audit.record(tx, {
      action: 'visit.check_out',
      entityType: 'visit',
      entityId: id,
      before: { presence: 'INSIDE' },
      after: { presence: 'CHECKED_OUT', method: input.method, exitTime: exit.toISOString(), reason: input.reason ?? null, abandonedInterviews: open.map((o) => o.i.id) },
    });
    await emitEvent(tx, 'visit.checked_out', { type: 'visit', id }, { visitId: id, candidateId: v.candidateId, method: input.method, locationId: v.locationId });
    return after!;
  }

  // ----------------------------------------------------------------- update

  async update(me: Principal, id: string, input: UpdateVisitInput): Promise<VisitDetail> {
    await this.db.transaction(async (tx) => {
      const [v] = await tx.select().from(visits).where(eq(visits.id, id)).for('update');
      if (!v) throw NotFound('Visit');
      if (v.version !== input.version) throw StaleVersion();
      let added: string[] = [];
      if (input.addInterviewIds?.length) {
        if (v.presence !== 'INSIDE') throw new AppError(HttpStatus.CONFLICT, 'NOT_INSIDE', 'Candidate has already checked out');
        const location = await this.org.getLocation(v.locationId);
        const day = dayRange(localDate(new Date(), location.timezone), location.timezone);
        added = await this.validateInterviews(tx, input.addInterviewIds, v.candidateId, v.locationId, day);
        await tx.insert(visitInterviews).values(added.map((interviewId) => ({ visitId: id, interviewId })));
      }
      await tx
        .update(visits)
        .set({
          badgeNo: input.badgeNo !== undefined ? input.badgeNo : v.badgeNo,
          notes: input.notes !== undefined ? input.notes : v.notes,
          version: sql`${visits.version} + 1`,
        })
        .where(eq(visits.id, id));
      await this.audit.record(tx, { action: 'visit.update', entityType: 'visit', entityId: id, before: { badgeNo: v.badgeNo, notes: v.notes }, after: { badgeNo: input.badgeNo, notes: input.notes, addedInterviews: added } });
      await emitEvent(tx, 'visit.updated', { type: 'visit', id }, { visitId: id, locationId: v.locationId, addedInterviewIds: added });
    });
    return this.get(me, id);
  }
}
