import { Inject, Injectable } from '@nestjs/common';
import { type Database, interviews, locations, rooms, visitInterviews } from '@visitflow/db';
import { localDate } from '@visitflow/domain';
import { eq, inArray } from 'drizzle-orm';
import { DB } from '../infra/infra.module.js';
import { type NewNotification, NotificationsService } from '../notifications/notifications.service.js';
import { RealtimeService, rooms as rt } from '../realtime/realtime.js';

export const fmtTime = (d: Date, tz: string) => d.toLocaleTimeString('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
export const fmtDateTime = (d: Date, tz: string) =>
  d.toLocaleString('en-IN', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

interface OutboxEvent {
  id: string;
  type: string;
  payload: Record<string, unknown>;
}

/**
 * Turns domain events (from the outbox) into notifications and realtime pushes.
 * Dedupe keys include the outbox event id, so replaying an event never duplicates messages.
 */
@Injectable()
export class EventHandlers {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly n: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  async handle(e: OutboxEvent): Promise<void> {
    switch (e.type) {
      case 'visit.checked_in':
        return this.checkedIn(e);
      case 'visit.checked_out':
      case 'visit.updated':
        return this.boardChanged(e.payload.locationId as string);
      case 'interview.scheduled':
      case 'interview.changed':
      case 'interview.cancelled':
        return this.interviewChanged(e);
      case 'interview.started':
      case 'interview.completed':
        return this.interviewProgress(e);
      case 'eod.generated':
        return this.eodGenerated(e);
      case 'eod.item_unreachable':
        return this.eodUnreachable(e);
      default:
        return;
    }
  }

  private async tz(locationId: string) {
    const [l] = await this.db.select().from(locations).where(eq(locations.id, locationId));
    return l?.timezone ?? 'Asia/Kolkata';
  }

  private async boardChanged(locationId: string) {
    if (!locationId) return;
    await this.realtime.emit(rt.location(locationId), { type: 'board.changed', locationId });
    await this.realtime.emit(rt.location(locationId), { type: 'interviews.changed', locationId });
  }

  private async checkedIn(e: OutboxEvent) {
    const p = e.payload as { visitId: string; candidateId: string; interviewIds: string[]; unscheduled: boolean; locationId: string };
    const tz = await this.tz(p.locationId);
    const cand = await this.n.candidateContact(p.candidateId);
    if (!cand) return;
    const out: NewNotification[] = [];
    const ivs = p.interviewIds.length ? await this.db.select().from(interviews).where(inArray(interviews.id, p.interviewIds)) : [];
    const roomRows = await this.db.select().from(rooms);
    const panel = await this.n.panelistsOf(p.interviewIds);

    for (const pl of panel) {
      const iv = ivs.find((i) => i.id === pl.interviewId)!;
      const room = roomRows.find((r) => r.id === iv.roomId)?.name ?? '—';
      const title = `${cand.name} has arrived`;
      const body = `${cand.name} checked in for your ${fmtTime(iv.scheduledStart, tz)} ${iv.roundType} interview (${room}) and is waiting in the lobby.`;
      const payload = { visitId: p.visitId, interviewId: iv.id, candidateId: p.candidateId };
      out.push({ dedupeKey: `evt:${e.id}:inapp:${pl.userId}:${iv.id}`, type: 'candidate.arrived', channel: 'IN_APP', recipientUserId: pl.userId, title, body, payload });
      out.push({ dedupeKey: `evt:${e.id}:email:${pl.userId}:${iv.id}`, type: 'candidate.arrived', channel: 'EMAIL', recipientUserId: pl.userId, title, body, payload });
    }
    const taIds = p.unscheduled ? await this.n.usersWithPermission('interview:schedule', p.locationId) : await this.n.ownersOf(p.interviewIds);
    for (const ta of taIds) {
      const title = p.unscheduled ? `Unscheduled arrival: ${cand.name}` : `${cand.name} has arrived`;
      const body = p.unscheduled
        ? `${cand.name} checked in but has no interview scheduled for today. Please schedule or advise security.`
        : `${cand.name} checked in for ${ivs.length} interview(s) today.`;
      out.push({ dedupeKey: `evt:${e.id}:inapp:${ta}`, type: p.unscheduled ? 'candidate.unscheduled' : 'candidate.arrived', channel: 'IN_APP', recipientUserId: ta, title, body, payload: { visitId: p.visitId } });
      if (p.unscheduled) out.push({ dedupeKey: `evt:${e.id}:email:${ta}`, type: 'candidate.unscheduled', channel: 'EMAIL', recipientUserId: ta, title, body });
    }
    await this.n.send(out);
    await this.boardChanged(p.locationId);
  }

  private async interviewChanged(e: OutboxEvent) {
    const p = e.payload as {
      interviewId: string;
      panelistIds?: string[];
      changes?: string[];
      before?: { panelistIds: string[]; scheduledStart: string; roomId: string | null };
      after?: { panelistIds: string[] };
      reason?: string | null;
      status?: string;
    };
    const [iv] = await this.db.select().from(interviews).where(eq(interviews.id, p.interviewId));
    if (!iv) return;
    const tz = await this.tz(iv.locationId);
    const cand = await this.n.candidateContact(iv.candidateId);
    const [room] = iv.roomId ? await this.db.select().from(rooms).where(eq(rooms.id, iv.roomId)) : [];
    const when = fmtDateTime(iv.scheduledStart, tz);
    const where = iv.mode === 'VIRTUAL' ? `online${iv.meetingLink ? ` (${iv.meetingLink})` : ''}` : (room?.name ?? '');
    const out: NewNotification[] = [];

    let title: string;
    let staffBody: string;
    let candBody: string | null = null;
    if (e.type === 'interview.scheduled') {
      title = `New interview: ${cand?.name} — ${when}`;
      staffBody = `You are on the panel for ${cand?.name} (${iv.roundType}, round ${iv.roundNo}) on ${when}, ${where}.${iv.topics.length ? ` Topics: ${iv.topics.join(', ')}.` : ''}`;
      candBody = `Hi ${cand?.name}, your ${iv.roundType} interview is scheduled for ${when}${iv.mode === 'IN_PERSON' ? `. Please report to the security desk 10 minutes early` : `, ${where}`}.`;
    } else if (e.type === 'interview.cancelled') {
      title = `Interview cancelled: ${cand?.name} — ${when}`;
      staffBody = `The ${iv.roundType} interview with ${cand?.name} on ${when} was cancelled.${p.reason ? ` Reason: ${p.reason}` : ''}`;
      candBody = `Hi ${cand?.name}, your interview on ${when} has been cancelled. Our recruiting team will contact you.`;
    } else {
      title = `Interview updated: ${cand?.name} — ${when}`;
      staffBody = `The ${iv.roundType} interview with ${cand?.name} is now on ${when}, ${where}.${p.reason ? ` Note: ${p.reason}` : ''}`;
      const timeOrRoom = p.changes?.some((c) => c === 'RESCHEDULED' || c === 'ROOM_CHANGED');
      if (timeOrRoom) candBody = `Hi ${cand?.name}, your interview has been updated: ${when}, ${where}.`;
    }

    const recipients = new Set<string>([...(p.panelistIds ?? []), ...(p.before?.panelistIds ?? []), ...(p.after?.panelistIds ?? [])]);
    if (!recipients.size) for (const pl of await this.n.panelistsOf([iv.id])) recipients.add(pl.userId);
    for (const u of recipients) {
      const removed = p.before && p.after && p.before.panelistIds.includes(u) && !p.after.panelistIds.includes(u);
      const body = removed ? `You have been removed from the panel for ${cand?.name} (${when}).` : staffBody;
      out.push({ dedupeKey: `evt:${e.id}:inapp:${u}`, type: e.type, channel: 'IN_APP', recipientUserId: u, title, body, payload: { interviewId: iv.id } });
      out.push({ dedupeKey: `evt:${e.id}:email:${u}`, type: e.type, channel: 'EMAIL', recipientUserId: u, title, body });
    }
    if (cand && candBody && iv.scheduledEnd > new Date()) {
      if (cand.email) out.push({ dedupeKey: `evt:${e.id}:email:cand`, type: e.type, channel: 'EMAIL', recipientContact: cand.email, title: 'Your interview', body: candBody });
      if (cand.phone && e.type !== 'interview.scheduled') {
        out.push({ dedupeKey: `evt:${e.id}:sms:cand`, type: e.type, channel: 'SMS', recipientContact: cand.phone, title: 'Interview update', body: candBody });
      }
    }
    // Same-day changes matter to the security desk.
    if (localDate(iv.scheduledStart, tz) === localDate(new Date(), tz) && iv.mode === 'IN_PERSON' && e.type !== 'interview.scheduled') {
      for (const s of await this.n.usersWithPermission('visit:checkin', iv.locationId)) {
        out.push({ dedupeKey: `evt:${e.id}:inapp:${s}`, type: e.type, channel: 'IN_APP', recipientUserId: s, title, body: staffBody, payload: { interviewId: iv.id } });
      }
    }
    await this.n.send(out);
    await this.boardChanged(iv.locationId);
  }

  private async interviewProgress(e: OutboxEvent) {
    const [iv] = await this.db.select().from(interviews).where(eq(interviews.id, e.payload.interviewId as string));
    if (iv) await this.boardChanged(iv.locationId);
  }

  private async eodGenerated(e: OutboxEvent) {
    const p = e.payload as { reportId: string; locationId: string; date: string; stillInside: number };
    const users = new Set([...(await this.n.usersWithPermission('eod:resolve', p.locationId)), ...(await this.n.usersWithPermission('interview:schedule', p.locationId))]);
    const title = p.stillInside ? `EOD: ${p.stillInside} candidate(s) not checked out` : 'EOD: all candidates checked out';
    const body = p.stillInside
      ? `End-of-day report for ${p.date}: ${p.stillInside} candidate(s) are still marked inside. Security: please verify physical presence and contact them.`
      : `End-of-day report for ${p.date}: no candidates remain inside.`;
    const out: NewNotification[] = [];
    for (const u of users) {
      out.push({ dedupeKey: `evt:${e.id}:inapp:${u}`, type: 'eod.generated', channel: 'IN_APP', recipientUserId: u, title, body, payload: { reportId: p.reportId } });
      if (p.stillInside) out.push({ dedupeKey: `evt:${e.id}:email:${u}`, type: 'eod.generated', channel: 'EMAIL', recipientUserId: u, title, body });
    }
    await this.n.send(out);
    await this.realtime.emit(rt.location(p.locationId), { type: 'eod.changed', locationId: p.locationId });
  }

  private async eodUnreachable(e: OutboxEvent) {
    const p = e.payload as { visitId: string; candidateId: string; locationId: string; notes: string | null };
    const cand = await this.n.candidateContact(p.candidateId);
    const ivIds = (await this.db.select().from(visitInterviews).where(eq(visitInterviews.visitId, p.visitId))).map((r) => r.interviewId);
    const users = new Set([...(await this.n.ownersOf(ivIds)), ...(await this.n.usersWithPermission('dashboard:admin', p.locationId)), ...(await this.n.usersWithPermission('interview:schedule', p.locationId))]);
    const title = `Unable to reach ${cand?.name}`;
    const body = `Security could not locate or reach ${cand?.name} (${cand?.phone ?? 'no phone'}), who is still marked inside.${p.notes ? ` Notes: ${p.notes}` : ''} Please follow up.`;
    const out: NewNotification[] = [];
    for (const u of users) {
      out.push({ dedupeKey: `evt:${e.id}:inapp:${u}`, type: 'eod.unreachable', channel: 'IN_APP', recipientUserId: u, title, body, payload: { visitId: p.visitId } });
      out.push({ dedupeKey: `evt:${e.id}:email:${u}`, type: 'eod.unreachable', channel: 'EMAIL', recipientUserId: u, title, body });
    }
    await this.n.send(out);
    await this.realtime.emit(rt.location(p.locationId), { type: 'eod.changed', locationId: p.locationId });
  }
}
