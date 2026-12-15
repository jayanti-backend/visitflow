import { Inject, Injectable } from '@nestjs/common';
import type { EodItem, EodListItem, EodReport, ResolveEodItemInput } from '@visitflow/contracts';
import { type Database, type DbOrTx, candidates, eodReportItems, eodReports, interviewPanelists, interviews, users, visitInterviews, visits } from '@visitflow/db';
import { dayRange } from '@visitflow/domain';
import { and, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { Conflict, NotFound } from '../common/errors.js';
import { emitEvent } from '../common/outbox.js';
import { DB } from '../infra/infra.module.js';
import { OrgService } from '../org/org.service.js';
import { VisitsService } from '../visits/visits.service.js';

@Injectable()
export class EodService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
    private readonly org: OrgService,
    private readonly visits: VisitsService,
  ) {}

  /**
   * Snapshot every candidate still INSIDE at `locationId` for `date`.
   * Idempotent: re-running for the same day adds newly-inside visits to the existing report
   * (never removes items, never checks anyone out).
   */
  async generate(locationId: string, date: string, actorId: string | null): Promise<{ id: string; created: boolean }> {
    const location = await this.org.getLocation(locationId);
    const day = dayRange(date, location.timezone);
    return this.db.transaction(async (tx) => {
      const inside = await tx
        .select()
        .from(visits)
        .where(and(eq(visits.locationId, locationId), eq(visits.presence, 'INSIDE'), lt(visits.checkedInAt, day.end)));
      const [{ total } = { total: 0 }] = await tx
        .select({ total: sql<number>`count(*)::int` })
        .from(visits)
        .where(and(eq(visits.locationId, locationId), gte(visits.checkedInAt, day.start), lt(visits.checkedInAt, day.end)));
      const summary = { totalVisits: total, stillInside: inside.length, carriedOver: inside.filter((v) => v.checkedInAt < day.start).length };

      const [created] = await tx
        .insert(eodReports)
        .values({ locationId, businessDate: date, generatedBy: actorId, summary })
        .onConflictDoNothing({ target: [eodReports.locationId, eodReports.businessDate] })
        .returning();
      const report = created ?? (await tx.select().from(eodReports).where(and(eq(eodReports.locationId, locationId), eq(eodReports.businessDate, date))))[0]!;
      if (!created) await tx.update(eodReports).set({ summary }).where(eq(eodReports.id, report.id));

      if (inside.length) {
        await tx
          .insert(eodReportItems)
          .values(inside.map((v) => ({ reportId: report.id, visitId: v.id, carriedOver: v.checkedInAt < day.start })))
          .onConflictDoNothing({ target: [eodReportItems.reportId, eodReportItems.visitId] });
      }
      await this.audit.record(tx, { action: created ? 'eod.generate' : 'eod.refresh', entityType: 'eod_report', entityId: report.id, actorUserId: actorId, after: summary });
      if (created) await emitEvent(tx, 'eod.generated', { type: 'eod_report', id: report.id }, { reportId: report.id, locationId, date, stillInside: inside.length });
      return { id: report.id, created: !!created };
    });
  }

  async list(locationId: string): Promise<EodListItem[]> {
    const by = alias(users, 'gen_by');
    const rows = await this.db
      .select({
        r: eodReports,
        byName: by.name,
        pending: sql<number>`(select count(*)::int from eod_report_items i join visits v on v.id = i.visit_id where i.report_id = ${eodReports.id} and i.resolution = 'PENDING' and v.presence = 'INSIDE')`,
      })
      .from(eodReports)
      .leftJoin(by, eq(by.id, eodReports.generatedBy))
      .where(eq(eodReports.locationId, locationId))
      .orderBy(desc(eodReports.businessDate))
      .limit(60);
    return rows.map(({ r, byName, pending }) => ({
      id: r.id,
      locationId: r.locationId,
      businessDate: r.businessDate,
      generatedAt: r.generatedAt.toISOString(),
      generatedByName: byName,
      summary: r.summary as EodReport['summary'],
      pending,
    }));
  }

  async get(id: string): Promise<EodReport> {
    const by = alias(users, 'gen_by');
    const [row] = await this.db.select({ r: eodReports, byName: by.name }).from(eodReports).leftJoin(by, eq(by.id, eodReports.generatedBy)).where(eq(eodReports.id, id));
    if (!row) throw NotFound('EOD report');
    const resolver = alias(users, 'resolver');
    const items = await this.db
      .select({ i: eodReportItems, v: visits, c: candidates, resolverName: resolver.name })
      .from(eodReportItems)
      .innerJoin(visits, eq(visits.id, eodReportItems.visitId))
      .innerJoin(candidates, eq(candidates.id, visits.candidateId))
      .leftJoin(resolver, eq(resolver.id, eodReportItems.resolvedBy))
      .where(eq(eodReportItems.reportId, id))
      .orderBy(visits.checkedInAt);

    const visitIds = items.map((x) => x.v.id);
    const ivs = visitIds.length
      ? await this.db
          .select({ visitId: visitInterviews.visitId, end: interviews.scheduledEnd, panelist: users.name })
          .from(visitInterviews)
          .innerJoin(interviews, eq(interviews.id, visitInterviews.interviewId))
          .leftJoin(interviewPanelists, eq(interviewPanelists.interviewId, interviews.id))
          .leftJoin(users, eq(users.id, interviewPanelists.userId))
          .where(inArray(visitInterviews.visitId, visitIds))
      : [];

    const out: EodItem[] = items.map(({ i, v, c, resolverName }) => {
      const mine = ivs.filter((x) => x.visitId === v.id);
      const lastEnd = mine.reduce<Date | null>((m, x) => (!m || x.end > m ? x.end : m), null);
      return {
        id: i.id,
        visitId: v.id,
        candidate: { id: c.id, fullName: c.fullName, phone: c.phone, email: c.email },
        checkedInAt: v.checkedInAt.toISOString(),
        badgeNo: v.badgeNo,
        hasPhoto: !!v.photoMediaId,
        photoMediaId: v.photoMediaId,
        carriedOver: i.carriedOver,
        lastInterviewEnd: lastEnd?.toISOString() ?? null,
        panelists: [...new Set(mine.map((x) => x.panelist).filter((x): x is string => !!x))],
        presenceNow: v.presence,
        resolution: i.resolution,
        contactAttempts: i.contactAttempts,
        notes: i.notes,
        resolvedByName: resolverName,
        resolvedAt: i.resolvedAt?.toISOString() ?? null,
      };
    });
    return {
      id: row.r.id,
      locationId: row.r.locationId,
      businessDate: row.r.businessDate,
      generatedAt: row.r.generatedAt.toISOString(),
      generatedByName: row.byName,
      summary: row.r.summary as EodReport['summary'],
      items: out,
    };
  }

  async resolve(me: Principal, itemId: string, input: ResolveEodItemInput): Promise<EodReport> {
    const reportId = await this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx, itemId);
      const [v] = await tx.select().from(visits).where(eq(visits.id, item.visitId));
      if (input.resolution === 'CONTACTED_LEFT') {
        if (v!.presence !== 'INSIDE') throw Conflict('ALREADY_CHECKED_OUT', 'This candidate has already been checked out');
        // A person (security) records the verified exit. Never automatic.
        await this.visits.checkOutTx(tx, me, v!.id, { version: v!.version, method: 'VERIFIED_ABSENT', exitTime: input.exitTime!, reason: input.notes! });
      }
      await tx
        .update(eodReportItems)
        .set({ resolution: input.resolution, notes: input.notes ?? item.notes, resolvedBy: me.id, resolvedAt: new Date() })
        .where(eq(eodReportItems.id, itemId));
      await this.audit.record(tx, { action: 'eod.resolve', entityType: 'eod_item', entityId: itemId, before: { resolution: item.resolution }, after: input });
      if (input.resolution === 'UNREACHABLE') {
        await emitEvent(tx, 'eod.item_unreachable', { type: 'eod_item', id: itemId }, { itemId, visitId: v!.id, candidateId: v!.candidateId, locationId: v!.locationId, notes: input.notes ?? null });
      }
      return item.reportId;
    });
    return this.get(reportId);
  }

  async addContactAttempt(me: Principal, itemId: string, outcome: string, note?: string): Promise<EodReport> {
    const reportId = await this.db.transaction(async (tx) => {
      const item = await this.lockItem(tx, itemId);
      const attempts = [...item.contactAttempts, { at: new Date().toISOString(), by: me.name, outcome, ...(note ? { note } : {}) }];
      await tx.update(eodReportItems).set({ contactAttempts: attempts }).where(eq(eodReportItems.id, itemId));
      await this.audit.record(tx, { action: 'eod.contact_attempt', entityType: 'eod_item', entityId: itemId, after: { outcome, note } });
      return item.reportId;
    });
    return this.get(reportId);
  }

  async csv(id: string): Promise<string> {
    const r = await this.get(id);
    const head = ['Candidate', 'Phone', 'Checked in', 'Badge', 'Carried over', 'Last interview end', 'Interviewers', 'Presence now', 'Resolution', 'Notes', 'Resolved by', 'Resolved at'];
    const rows = r.items.map((i) => [
      i.candidate.fullName,
      i.candidate.phone ?? '',
      i.checkedInAt,
      i.badgeNo ?? '',
      i.carriedOver ? 'yes' : 'no',
      i.lastInterviewEnd ?? '',
      i.panelists.join('; '),
      i.presenceNow,
      i.resolution,
      i.notes ?? '',
      i.resolvedByName ?? '',
      i.resolvedAt ?? '',
    ]);
    return toCsv([head, ...rows]);
  }

  private async lockItem(tx: DbOrTx, id: string) {
    const [item] = await tx.select().from(eodReportItems).where(eq(eodReportItems.id, id)).for('update');
    if (!item) throw NotFound('EOD item');
    return item;
  }
}

/** RFC 4180 CSV; neutralises spreadsheet formula injection. */
export function toCsv(rows: unknown[][]): string {
  const cell = (v: unknown) => {
    let s = v == null ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
