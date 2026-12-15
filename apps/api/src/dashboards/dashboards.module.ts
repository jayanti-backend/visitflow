import { Controller, Get, Inject, Injectable, Module, Query, Res } from '@nestjs/common';
import { DashboardQuery, ReportQuery } from '@visitflow/contracts';
import {
  type Database,
  auditLogs,
  candidates,
  eodReportItems,
  interviewPanelists,
  interviews,
  notifications,
  rooms,
  roles,
  userRoles,
  users,
  visits,
} from '@visitflow/db';
import { dayRange, localDate } from '@visitflow/domain';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { Response } from 'express';
import { CurrentUser, type Principal, RequirePermissions } from '../auth/principal.js';
import { zod } from '../common/zod.pipe.js';
import { toCsv } from '../eod/eod.service.js';
import { DB } from '../infra/infra.module.js';
import { InterviewsService } from '../interviews/interviews.service.js';
import { OrgService } from '../org/org.service.js';
import { VisitsService } from '../visits/visits.service.js';

const count = sql<number>`count(*)::int`;

@Injectable()
export class DashboardsService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly org: OrgService,
    private readonly visits: VisitsService,
    private readonly interviews: InterviewsService,
  ) {}

  async ta(me: Principal, q: DashboardQuery) {
    const loc = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const date = this.org.businessDate(loc, q.date);
    const [board, ivs] = await Promise.all([
      this.visits.board(me, { date, locationId: loc.id }),
      this.interviews.list(me, { date, locationId: loc.id }),
    ]);
    const act = (a: string) => board.filter((b) => b.activity === a).length;
    const byInterviewer = new Map<string, { userId: string; name: string; total: number; completed: number }>();
    const byHour = new Map<number, number>();
    for (const i of ivs) {
      if (i.status === 'CANCELLED') continue;
      for (const p of i.panelists) {
        const e = byInterviewer.get(p.userId) ?? { userId: p.userId, name: p.name, total: 0, completed: 0 };
        e.total++;
        if (i.status === 'COMPLETED') e.completed++;
        byInterviewer.set(p.userId, e);
      }
      const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: loc.timezone }).format(new Date(i.scheduledStart)));
      byHour.set(hour, (byHour.get(hour) ?? 0) + 1);
    }
    return {
      date,
      kpis: {
        scheduled: ivs.filter((i) => i.status !== 'CANCELLED').length,
        expected: act('EXPECTED') + act('LATE'),
        inside: board.filter((b) => b.visit?.presence === 'INSIDE').length,
        interviewing: act('INTERVIEWING'),
        completed: ivs.filter((i) => i.status === 'COMPLETED').length,
        cancelled: ivs.filter((i) => i.status === 'CANCELLED').length,
        noShow: ivs.filter((i) => i.status === 'NO_SHOW').length,
        pendingCheckout: act('AWAITING_CHECKOUT') + act('OVERDUE'),
        overdue: act('OVERDUE'),
      },
      byInterviewer: [...byInterviewer.values()].sort((a, b) => b.total - a.total),
      byHour: [...byHour.entries()].sort((a, b) => a[0] - b[0]).map(([hour, c]) => ({ hour, count: c })),
    };
  }

  async security(me: Principal, q: DashboardQuery) {
    const loc = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const date = this.org.businessDate(loc, q.date);
    const day = dayRange(date, loc.timezone);
    const board = await this.visits.board(me, { date, locationId: loc.id });
    const act = (a: string) => board.filter((b) => b.activity === a).length;
    const [{ n: checkedInToday } = { n: 0 }] = await this.db
      .select({ n: count })
      .from(visits)
      .where(and(eq(visits.locationId, loc.id), gte(visits.checkedInAt, day.start), lt(visits.checkedInAt, day.end)));
    const [{ n: pendingEodItems } = { n: 0 }] = await this.db
      .select({ n: count })
      .from(eodReportItems)
      .innerJoin(visits, eq(visits.id, eodReportItems.visitId))
      .where(and(eq(eodReportItems.resolution, 'PENDING'), eq(visits.presence, 'INSIDE'), eq(visits.locationId, loc.id)));
    return {
      date,
      kpis: {
        expected: act('EXPECTED'),
        late: act('LATE'),
        checkedInToday,
        waiting: act('WAITING'),
        interviewing: act('INTERVIEWING'),
        awaitingCheckout: act('AWAITING_CHECKOUT'),
        overdue: act('OVERDUE'),
        inside: board.filter((b) => b.visit?.presence === 'INSIDE').length,
        pendingEodItems,
      },
    };
  }

  async interviewer(me: Principal, q: DashboardQuery) {
    const loc = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const date = this.org.businessDate(loc, q.date);
    const ivs = await this.interviews.list(me, { date, locationId: loc.id, mine: true });
    const now = Date.now();
    const live = ivs.filter((i) => i.status !== 'CANCELLED');
    return {
      date,
      kpis: {
        today: live.length,
        completed: live.filter((i) => i.status === 'COMPLETED').length,
        upcoming: live.filter((i) => i.status === 'SCHEDULED' && new Date(i.scheduledStart).getTime() > now).length,
        arrived: live.filter((i) => i.status === 'SCHEDULED' && (i.arrival.activity === 'WAITING' || i.arrival.activity === 'INTERVIEWING')).length,
        inProgress: live.filter((i) => i.status === 'IN_PROGRESS').length,
      },
    };
  }

  async admin(me: Principal) {
    const loc = await this.org.resolveLocation(null, me.homeLocationId);
    const today = dayRange(localDate(new Date(), loc.timezone), loc.timezone);
    const since30 = new Date(Date.now() - 30 * 86_400_000);
    const since24 = new Date(Date.now() - 86_400_000);
    const n = async (q: Promise<Array<{ n: number }>>) => (await q)[0]?.n ?? 0;

    const userRows = await this.db.select({ status: users.status, n: count }).from(users).groupBy(users.status);
    const roleRows = await this.db
      .select({ code: roles.code, n: count })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .innerJoin(users, eq(users.id, userRoles.userId))
      .where(eq(users.status, 'ACTIVE'))
      .groupBy(roles.code);
    const actor = alias(users, 'actor');
    const recent = await this.db
      .select({ action: auditLogs.action, actorName: actor.name, at: auditLogs.at })
      .from(auditLogs)
      .leftJoin(actor, eq(actor.id, auditLogs.actorUserId))
      .orderBy(desc(auditLogs.id))
      .limit(10);

    return {
      users: {
        active: userRows.find((r) => r.status === 'ACTIVE')?.n ?? 0,
        disabled: userRows.find((r) => r.status === 'DISABLED')?.n ?? 0,
        byRole: Object.fromEntries(roleRows.map((r) => [r.code, r.n])),
      },
      visits: {
        today: await n(this.db.select({ n: count }).from(visits).where(and(gte(visits.checkedInAt, today.start), lt(visits.checkedInAt, today.end)))),
        last30Days: await n(this.db.select({ n: count }).from(visits).where(gte(visits.checkedInAt, since30))),
        insideNow: await n(this.db.select({ n: count }).from(visits).where(eq(visits.presence, 'INSIDE'))),
      },
      interviews: {
        today: await n(this.db.select({ n: count }).from(interviews).where(and(gte(interviews.scheduledStart, today.start), lt(interviews.scheduledStart, today.end)))),
        last30Days: await n(this.db.select({ n: count }).from(interviews).where(gte(interviews.scheduledStart, since30))),
      },
      notifications: {
        failed24h: await n(this.db.select({ n: count }).from(notifications).where(and(eq(notifications.status, 'FAILED'), gte(notifications.createdAt, since24)))),
        pending: await n(this.db.select({ n: count }).from(notifications).where(eq(notifications.status, 'PENDING'))),
        sent24h: await n(this.db.select({ n: count }).from(notifications).where(and(eq(notifications.status, 'SENT'), gte(notifications.createdAt, since24)))),
      },
      rooms: await n(this.db.select({ n: count }).from(rooms).where(eq(rooms.isActive, true))),
      recentAudit: recent.map((r) => ({ action: r.action, actorName: r.actorName, at: r.at.toISOString() })),
    };
  }

  // ------------------------------------------------------------- reports

  async interviewsCsv(me: Principal, q: ReportQuery): Promise<string> {
    const loc = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const start = dayRange(q.from, loc.timezone).start;
    const end = dayRange(q.to, loc.timezone).end;
    const rows = await this.db
      .select({ i: interviews, c: candidates, room: rooms.name })
      .from(interviews)
      .innerJoin(candidates, eq(candidates.id, interviews.candidateId))
      .leftJoin(rooms, eq(rooms.id, interviews.roomId))
      .where(and(eq(interviews.locationId, loc.id), gte(interviews.scheduledStart, start), lt(interviews.scheduledStart, end)))
      .orderBy(interviews.scheduledStart);
    const panel = rows.length
      ? await this.db
          .select({ id: interviewPanelists.interviewId, name: users.name })
          .from(interviewPanelists)
          .innerJoin(users, eq(users.id, interviewPanelists.userId))
          .where(inArray(interviewPanelists.interviewId, rows.map((r) => r.i.id)))
      : [];
    const fmt = (d: Date | null) => (d ? d.toLocaleString('en-IN', { timeZone: loc.timezone }) : '');
    return toCsv([
      ['Candidate', 'Phone', 'Round', 'Type', 'Mode', 'Room', 'Interviewers', 'Topics', 'Scheduled start', 'Scheduled end', 'Status', 'Actual start', 'Actual end', 'Cancel reason'],
      ...rows.map(({ i, c, room }) => [
        c.fullName,
        c.phone,
        i.roundNo,
        i.roundType,
        i.mode,
        room,
        panel.filter((p) => p.id === i.id).map((p) => p.name).join('; '),
        i.topics.join('; '),
        fmt(i.scheduledStart),
        fmt(i.scheduledEnd),
        i.status,
        fmt(i.actualStart),
        fmt(i.actualEnd),
        i.cancelReason,
      ]),
    ]);
  }

  async visitsCsv(me: Principal, q: ReportQuery): Promise<string> {
    const loc = await this.org.resolveLocation(q.locationId, me.homeLocationId);
    const start = dayRange(q.from, loc.timezone).start;
    const end = dayRange(q.to, loc.timezone).end;
    const inBy = alias(users, 'in_by');
    const outBy = alias(users, 'out_by');
    const rows = await this.db
      .select({ v: visits, c: candidates, inBy: inBy.name, outBy: outBy.name })
      .from(visits)
      .innerJoin(candidates, eq(candidates.id, visits.candidateId))
      .leftJoin(inBy, eq(inBy.id, visits.checkedInBy))
      .leftJoin(outBy, eq(outBy.id, visits.checkedOutBy))
      .where(and(eq(visits.locationId, loc.id), gte(visits.checkedInAt, start), lt(visits.checkedInAt, end)))
      .orderBy(visits.checkedInAt);
    const fmt = (d: Date | null) => (d ? d.toLocaleString('en-IN', { timeZone: loc.timezone }) : '');
    return toCsv([
      ['Candidate', 'Phone', 'Checked in', 'Checked in by', 'Checked out', 'Checked out by', 'Checkout method', 'Checkout reason', 'Unscheduled', 'Badge', 'Presence'],
      ...rows.map(({ v, c, inBy: a, outBy: b }) => [
        c.fullName,
        c.phone,
        fmt(v.checkedInAt),
        a,
        fmt(v.checkedOutAt),
        b,
        v.checkoutMethod,
        v.checkoutReason,
        v.isUnscheduled ? 'yes' : 'no',
        v.badgeNo,
        v.presence,
      ]),
    ]);
  }
}

@Controller('dashboards')
export class DashboardsController {
  constructor(private readonly d: DashboardsService) {}

  @Get('ta')
  @RequirePermissions('dashboard:ta')
  ta(@CurrentUser() me: Principal, @Query(zod(DashboardQuery)) q: DashboardQuery) {
    return this.d.ta(me, q);
  }

  @Get('security')
  @RequirePermissions('dashboard:security')
  security(@CurrentUser() me: Principal, @Query(zod(DashboardQuery)) q: DashboardQuery) {
    return this.d.security(me, q);
  }

  @Get('interviewer')
  @RequirePermissions('dashboard:interviewer')
  interviewer(@CurrentUser() me: Principal, @Query(zod(DashboardQuery)) q: DashboardQuery) {
    return this.d.interviewer(me, q);
  }

  @Get('admin')
  @RequirePermissions('dashboard:admin')
  admin(@CurrentUser() me: Principal) {
    return this.d.admin(me);
  }
}

@Controller('reports')
export class ReportsController {
  constructor(private readonly d: DashboardsService) {}

  @Get('interviews.csv')
  @RequirePermissions('report:read', 'interview:read')
  async interviews(@CurrentUser() me: Principal, @Query(zod(ReportQuery)) q: ReportQuery, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="interviews-${q.from}-to-${q.to}.csv"`);
    res.send(await this.d.interviewsCsv(me, q));
  }

  @Get('visits.csv')
  @RequirePermissions('report:read', 'visit:read')
  async visits(@CurrentUser() me: Principal, @Query(zod(ReportQuery)) q: ReportQuery, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="visits-${q.from}-to-${q.to}.csv"`);
    res.send(await this.d.visitsCsv(me, q));
  }
}

@Module({ controllers: [DashboardsController, ReportsController], providers: [DashboardsService] })
export class DashboardsModule {}
