import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Database, interviews, locations, outboxEvents, rooms, visitInterviews, visits } from '@visitflow/db';
import { dayRange, localDate, localIsoWeekday, localTime } from '@visitflow/domain';
import { and, asc, eq, gt, gte, inArray, isNull, lt, lte, sql } from 'drizzle-orm';
import { EodService } from '../eod/eod.service.js';
import { DB } from '../infra/infra.module.js';
import { type NewNotification, NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { EventHandlers, fmtTime } from './event-handlers.js';

const MIN = 60_000;
const ACTIVE = ['SCHEDULED', 'IN_PROGRESS'] as const;

/**
 * Time-driven triggers, evaluated from current DB state every minute.
 * Stateless and idempotent: every message has a dedupe key, so re-running a tick
 * (or running it on two workers) never sends duplicates, and reschedules/cancellations
 * need no job bookkeeping. Nothing here ever changes a visit's presence.
 */
@Injectable()
export class Scanner {
  private readonly logger = new Logger(Scanner.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly n: NotificationsService,
    private readonly settings: SettingsService,
    private readonly eod: EodService,
  ) {}

  async tick(now = new Date()): Promise<void> {
    const locs = await this.db.select().from(locations).where(eq(locations.isActive, true));
    for (const loc of locs) {
      try {
        await this.interviewEnds(loc, now);
        await this.checkoutReminders(loc, now);
        await this.endOfDay(loc, now);
      } catch (err) {
        this.logger.error({ err, location: loc.id }, 'scanner tick failed');
      }
    }
  }

  /** At scheduled end: ask interviewers to close the interview; tell the candidate to check out after their last round. */
  async interviewEnds(loc: typeof locations.$inferSelect, now: Date) {
    const ended = await this.db
      .select()
      .from(interviews)
      .where(
        and(
          eq(interviews.locationId, loc.id),
          eq(interviews.mode, 'IN_PERSON'),
          lte(interviews.scheduledEnd, now),
          gt(interviews.scheduledEnd, new Date(now.getTime() - 180 * MIN)),
          inArray(interviews.status, ['SCHEDULED', 'IN_PROGRESS', 'COMPLETED']),
        ),
      );
    if (!ended.length) return;
    const out: NewNotification[] = [];
    const panel = await this.n.panelistsOf(ended.map((i) => i.id));
    const roomRows = await this.db.select().from(rooms);
    const day = dayRange(localDate(now, loc.timezone), loc.timezone);

    for (const iv of ended) {
      const cand = await this.n.candidateContact(iv.candidateId);
      if (!cand) continue;
      if (iv.status !== 'COMPLETED') {
        const msg =
          iv.status === 'IN_PROGRESS'
            ? `The scheduled time for your interview with ${cand.name} has ended. Please mark it complete when you finish.`
            : `The ${fmtTime(iv.scheduledStart, loc.timezone)} interview with ${cand.name} was never started. Please start, complete, or ask TA to update it.`;
        for (const p of panel.filter((x) => x.interviewId === iv.id)) {
          out.push({ dedupeKey: `iv:${iv.id}:end:inapp:${p.userId}`, type: 'interview.time_ended', channel: 'IN_APP', recipientUserId: p.userId, title: 'Interview time ended', body: msg, payload: { interviewId: iv.id } });
        }
      }
      if (iv.status === 'IN_PROGRESS') continue; // candidate is still in the room
      const [inside] = await this.db.select().from(visits).where(and(eq(visits.candidateId, iv.candidateId), eq(visits.presence, 'INSIDE')));
      if (!inside) continue;
      const later = await this.db
        .select({ id: interviews.id })
        .from(interviews)
        .where(
          and(
            eq(interviews.candidateId, iv.candidateId),
            inArray(interviews.status, [...ACTIVE]),
            gt(interviews.scheduledEnd, iv.scheduledEnd),
            gte(interviews.scheduledStart, day.start),
            lt(interviews.scheduledStart, day.end),
          ),
        )
        .limit(1);
      if (later.length) continue; // more rounds today
      const room = roomRows.find((r) => r.id === iv.roomId)?.name;
      const body = `Hi ${cand.name}, your scheduled interview time${room ? ` (${room})` : ''} has ended. Before leaving, please check out at the security desk and return your visitor badge.`;
      if (cand.phone) out.push({ dedupeKey: `iv:${iv.id}:end:sms`, type: 'candidate.checkout_reminder', channel: 'SMS', recipientContact: cand.phone, title: 'Please check out', body });
      if (cand.email) out.push({ dedupeKey: `iv:${iv.id}:end:email`, type: 'candidate.checkout_reminder', channel: 'EMAIL', recipientContact: cand.email, title: 'Please check out at the security desk', body });
    }
    await this.n.send(out);
  }

  /** Second reminder and security/TA escalation for candidates who finished but are still marked inside. */
  async checkoutReminders(loc: typeof locations.$inferSelect, now: Date) {
    const s = await this.settings.get(loc.id);
    const inside = await this.db.select().from(visits).where(and(eq(visits.locationId, loc.id), eq(visits.presence, 'INSIDE')));
    if (!inside.length) return;
    const links = await this.db
      .select({ visitId: visitInterviews.visitId, i: interviews })
      .from(visitInterviews)
      .innerJoin(interviews, eq(interviews.id, visitInterviews.interviewId))
      .where(inArray(visitInterviews.visitId, inside.map((v) => v.id)));
    const securityIds = await this.n.usersWithPermission('visit:checkout', loc.id);
    const out: NewNotification[] = [];

    for (const v of inside) {
      const ivs = links.filter((l) => l.visitId === v.id).map((l) => l.i);
      if (!ivs.length) continue; // unscheduled walk-in: TA was alerted at arrival; EOD covers it
      const stillGoing = ivs.some((i) => i.status === 'IN_PROGRESS' || (i.status === 'SCHEDULED' && i.scheduledEnd > now));
      if (stillGoing) continue;
      const lastEnd = Math.max(...ivs.map((i) => Math.max(i.scheduledEnd.getTime(), i.actualEnd?.getTime() ?? 0)));
      const cand = await this.n.candidateContact(v.candidateId);
      if (!cand) continue;
      const panel = await this.n.panelistsOf(ivs.map((i) => i.id));

      if (now.getTime() >= lastEnd + s.checkoutReminder2AfterMin * MIN) {
        const body = `Reminder: ${cand.name}, our records show you have not checked out yet. Please check out at the security desk before leaving.`;
        if (cand.phone) out.push({ dedupeKey: `visit:${v.id}:r2:sms`, type: 'candidate.checkout_reminder_2', channel: 'SMS', recipientContact: cand.phone, title: 'Checkout reminder', body });
        if (cand.email) out.push({ dedupeKey: `visit:${v.id}:r2:email`, type: 'candidate.checkout_reminder_2', channel: 'EMAIL', recipientContact: cand.email, title: 'Checkout reminder', body });
        for (const p of new Set(panel.map((x) => x.userId))) {
          out.push({
            dedupeKey: `visit:${v.id}:r2:inapp:${p}`,
            type: 'candidate.not_checked_out',
            channel: 'IN_APP',
            recipientUserId: p,
            title: `${cand.name} has not checked out`,
            body: `${cand.name}'s interviews ended ${Math.round((now.getTime() - lastEnd) / MIN)} min ago but they are still marked inside. If they have left, inform security.`,
            payload: { visitId: v.id },
          });
        }
      }
      if (now.getTime() >= lastEnd + s.escalateSecurityTaAfterMin * MIN) {
        const recipients = new Set([...securityIds, ...(await this.n.ownersOf(ivs.map((i) => i.id)))]);
        const title = `Still inside: ${cand.name}`;
        const body = `${cand.name} (${cand.phone ?? 'no phone'}, badge ${v.badgeNo ?? '—'}) finished interviews at ${fmtTime(new Date(lastEnd), loc.timezone)} but has not checked out. Please verify their presence.`;
        for (const u of recipients) {
          out.push({ dedupeKey: `visit:${v.id}:esc:inapp:${u}`, type: 'visit.escalation', channel: 'IN_APP', recipientUserId: u, title, body, payload: { visitId: v.id } });
          out.push({ dedupeKey: `visit:${v.id}:esc:email:${u}`, type: 'visit.escalation', channel: 'EMAIL', recipientUserId: u, title, body });
        }
      }
    }
    await this.n.send(out);
  }

  /** Generate the EOD report once the configured local time has passed on a working day. */
  async endOfDay(loc: typeof locations.$inferSelect, now: Date) {
    const s = await this.settings.get(loc.id);
    if (!s.workingDays.includes(localIsoWeekday(now, loc.timezone))) return;
    if (localTime(now, loc.timezone) < s.eodTime) return;
    const { created } = await this.eod.generate(loc.id, localDate(now, loc.timezone), null);
    if (created) this.logger.log(`EOD report generated for ${loc.name}`);
  }
}

/**
 * Transactional-outbox relay: claims unprocessed events with SKIP LOCKED (safe with
 * several workers), runs handlers, marks them processed. Failed events are retried
 * with a cap; after 10 attempts they stay unprocessed and visible for investigation.
 */
@Injectable()
export class OutboxRelay {
  private readonly logger = new Logger(OutboxRelay.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly handlers: EventHandlers,
  ) {}

  async drain(batch = 50): Promise<number> {
    const claimed = await this.db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(outboxEvents)
        .where(and(isNull(outboxEvents.processedAt), lt(outboxEvents.attempts, 10)))
        .orderBy(asc(outboxEvents.createdAt))
        .limit(batch)
        .for('update', { skipLocked: true });
      if (rows.length) {
        await tx
          .update(outboxEvents)
          .set({ attempts: sql`${outboxEvents.attempts} + 1` })
          .where(inArray(outboxEvents.id, rows.map((r) => r.id)));
      }
      return rows;
    });
    for (const e of claimed) {
      try {
        await this.handlers.handle({ id: e.id, type: e.type, payload: e.payload as Record<string, unknown> });
        await this.db.update(outboxEvents).set({ processedAt: new Date(), lastError: null }).where(eq(outboxEvents.id, e.id));
      } catch (err) {
        this.logger.error({ err, event: e.type, id: e.id }, 'outbox handler failed');
        await this.db.update(outboxEvents).set({ lastError: (err as Error).message.slice(0, 500) }).where(eq(outboxEvents.id, e.id));
      }
    }
    return claimed.length;
  }
}
