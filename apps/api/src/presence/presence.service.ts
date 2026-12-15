import { Inject, Injectable } from '@nestjs/common';
import { type Database, interviewPanelists, interviews, rooms, users, visitInterviews, visits } from '@visitflow/db';
import { type ActivityStatus, type SystemSettings, deriveActivity, isOverrun } from '@visitflow/domain';
import { and, asc, desc, eq, gte, inArray, lt, or } from 'drizzle-orm';
import { DB } from '../infra/infra.module.js';

export type InterviewRow = typeof interviews.$inferSelect;
export type VisitRow = typeof visits.$inferSelect;

export interface CandidateDayState {
  candidateId: string;
  /** The visit relevant to this day: linked to one of the day's interviews, checked in that day, or still inside. */
  visit: VisitRow | null;
  interviews: InterviewRow[];
  activity: ActivityStatus | null;
  carriedOver: boolean;
}

/**
 * Builds the derived "where is this candidate and what are they doing" view for a business day.
 * Activity is always computed from presence + interview states (never stored).
 */
@Injectable()
export class PresenceService {
  constructor(@Inject(DB) private readonly db: Database) {}

  async dayStates(
    candidateIds: string[],
    day: { start: Date; end: Date },
    settings: Pick<SystemSettings, 'lateGraceMin' | 'escalateSecurityTaAfterMin'>,
    now = new Date(),
  ): Promise<Map<string, CandidateDayState>> {
    const out = new Map<string, CandidateDayState>();
    if (candidateIds.length === 0) return out;

    const dayInterviews = await this.db
      .select()
      .from(interviews)
      .where(and(inArray(interviews.candidateId, candidateIds), gte(interviews.scheduledStart, day.start), lt(interviews.scheduledStart, day.end)))
      .orderBy(asc(interviews.scheduledStart));

    const candidateVisits = await this.db
      .select()
      .from(visits)
      .where(
        and(
          inArray(visits.candidateId, candidateIds),
          or(eq(visits.presence, 'INSIDE'), and(gte(visits.checkedInAt, day.start), lt(visits.checkedInAt, day.end))),
        ),
      )
      .orderBy(desc(visits.checkedInAt));

    for (const id of candidateIds) {
      const ivs = dayInterviews.filter((i) => i.candidateId === id);
      // Prefer a visit currently INSIDE, then the most recent visit of the day.
      const vs = candidateVisits.filter((v) => v.candidateId === id);
      const visit = vs.find((v) => v.presence === 'INSIDE') ?? vs[0] ?? null;
      const relevant = visit && visit.presence === 'CHECKED_OUT' && visit.checkedInAt < day.start ? null : visit;
      const activity = deriveActivity({
        presence: relevant?.presence ?? null,
        interviews: ivs.map((i) => ({ status: i.status, mode: i.mode, scheduledStart: i.scheduledStart, scheduledEnd: i.scheduledEnd })),
        now,
        lateGraceMinutes: settings.lateGraceMin,
        overdueAfterMinutes: settings.escalateSecurityTaAfterMin,
      });
      out.set(id, {
        candidateId: id,
        visit: relevant,
        interviews: ivs,
        activity,
        carriedOver: !!relevant && relevant.presence === 'INSIDE' && relevant.checkedInAt < day.start,
      });
    }
    return out;
  }

  /** Panelist names and room names for display, keyed by interview id. */
  async decorations(interviewIds: string[]) {
    const panel = new Map<string, Array<{ userId: string; name: string; isLead: boolean }>>();
    const roomById = new Map<string, { id: string; name: string; floor: string | null }>();
    if (interviewIds.length === 0) return { panel, roomById };
    const p = await this.db
      .select({ interviewId: interviewPanelists.interviewId, userId: users.id, name: users.name, isLead: interviewPanelists.isLead })
      .from(interviewPanelists)
      .innerJoin(users, eq(users.id, interviewPanelists.userId))
      .where(inArray(interviewPanelists.interviewId, interviewIds))
      .orderBy(desc(interviewPanelists.isLead), asc(users.name));
    for (const r of p) panel.set(r.interviewId, [...(panel.get(r.interviewId) ?? []), { userId: r.userId, name: r.name, isLead: r.isLead }]);
    const rs = await this.db.select().from(rooms);
    for (const r of rs) roomById.set(r.id, { id: r.id, name: r.name, floor: r.floor });
    return { panel, roomById };
  }

  async linkedInterviewIds(visitId: string): Promise<string[]> {
    const rows = await this.db.select({ id: visitInterviews.interviewId }).from(visitInterviews).where(eq(visitInterviews.visitId, visitId));
    return rows.map((r) => r.id);
  }

  overrun(i: InterviewRow, now = new Date()): boolean {
    return isOverrun(i, now);
  }
}
