import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { Candidate, CandidateInput, CandidateListQuery, UpdateCandidateInput } from '@visitflow/contracts';
import { type Database, type DbOrTx, candidates, consents, interviewPanelists, interviews, visits } from '@visitflow/db';
import { and, asc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import type { Principal } from '../auth/principal.js';
import { AppError, Conflict, NotFound, StaleVersion } from '../common/errors.js';
import { decodeCursor, toPage } from '../common/pagination.js';
import { DB } from '../infra/infra.module.js';

type Row = typeof candidates.$inferSelect;
export type CandidateView = 'full' | 'desk' | 'assigned';

export function maskPhone(p: string | null): string | null {
  return p ? `${p.slice(0, 3)}••••••${p.slice(-2)}` : null;
}

export function toCandidate(c: Row, view: CandidateView): Candidate {
  const full = view === 'full';
  return {
    id: c.id,
    fullName: c.fullName,
    email: c.email,
    phone: view === 'assigned' ? maskPhone(c.phone) : c.phone,
    currentCompany: view === 'desk' ? null : c.currentCompany,
    experienceYears: view === 'desk' ? null : c.experienceYears,
    source: full ? c.source : null,
    notes: full ? c.notes : null,
    version: c.version,
    createdAt: c.createdAt.toISOString(),
  };
}

export function viewFor(me: Principal): CandidateView | null {
  if (me.permissions.has('candidate:read')) return 'full';
  if (me.permissions.has('candidate:read_desk')) return 'desk';
  if (me.permissions.has('candidate:read_assigned')) return 'assigned';
  return null;
}

const forbidden = () => new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'You do not have access to this candidate');

@Injectable()
export class CandidatesService {
  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  /** Interviewers may only see candidates they interview. */
  async assertCanView(me: Principal, candidateId: string): Promise<CandidateView> {
    const view = viewFor(me);
    if (!view) throw forbidden();
    if (view !== 'assigned') return view;
    const [hit] = await this.db
      .select({ id: interviews.id })
      .from(interviews)
      .innerJoin(interviewPanelists, eq(interviewPanelists.interviewId, interviews.id))
      .where(and(eq(interviews.candidateId, candidateId), eq(interviewPanelists.userId, me.id)))
      .limit(1);
    if (!hit) throw forbidden();
    return view;
  }

  async list(me: Principal, q: CandidateListQuery) {
    const view = viewFor(me);
    if (!view || view === 'assigned') throw forbidden();
    const where: SQL[] = [isNull(candidates.deletedAt)];
    if (q.q) {
      const term = q.q.replace(/[\\%_]/g, (m) => `\\${m}`);
      const digits = q.q.replace(/\D/g, '');
      const ors = [ilike(candidates.fullName, `%${term}%`), ilike(candidates.email, `%${term}%`)];
      if (digits.length >= 4) ors.push(ilike(candidates.phone, `%${digits}%`));
      where.push(or(...ors)!);
    }
    const cursor = decodeCursor<[string, string]>(q.cursor, 2);
    if (cursor) where.push(sql`(lower(${candidates.fullName}), ${candidates.id}) > (${cursor[0]}, ${cursor[1]}::uuid)`);
    const rows = await this.db
      .select()
      .from(candidates)
      .where(and(...where))
      .orderBy(asc(sql`lower(${candidates.fullName})`), asc(candidates.id))
      .limit(q.limit + 1);
    return toPage(rows, q.limit, (c) => toCandidate(c, view), (c) => [c.fullName.toLowerCase(), c.id]);
  }

  async get(me: Principal, id: string): Promise<Candidate> {
    const view = await this.assertCanView(me, id);
    const c = await this.find(this.db, id);
    return toCandidate(c, view);
  }

  async find(tx: DbOrTx, id: string): Promise<Row> {
    const [c] = await tx.select().from(candidates).where(and(eq(candidates.id, id), isNull(candidates.deletedAt)));
    if (!c) throw NotFound('Candidate');
    return c;
  }

  /** Possible duplicates by exact phone or email (case-insensitive). */
  async duplicates(me: Principal, phone?: string, email?: string): Promise<Candidate[]> {
    const view = viewFor(me);
    if (!view || view === 'assigned') throw forbidden();
    const ors: SQL[] = [];
    if (phone) ors.push(eq(candidates.phone, phone.replace(/[\s()-]/g, '')));
    if (email) ors.push(sql`lower(${candidates.email}) = ${email.trim().toLowerCase()}`);
    if (!ors.length) return [];
    const rows = await this.db
      .select()
      .from(candidates)
      .where(and(isNull(candidates.deletedAt), or(...ors)))
      .limit(5);
    return rows.map((c) => toCandidate(c, view));
  }

  async create(tx: DbOrTx, me: Principal, input: CandidateInput): Promise<Row> {
    if (input.phone) {
      const [dup] = await tx
        .select({ id: candidates.id, fullName: candidates.fullName })
        .from(candidates)
        .where(and(eq(candidates.phone, input.phone), isNull(candidates.deletedAt)));
      if (dup) throw Conflict('DUPLICATE_CANDIDATE', `A candidate with this phone already exists (${dup.fullName})`, { candidateId: dup.id });
    }
    const [c] = await tx
      .insert(candidates)
      .values({
        fullName: input.fullName,
        email: input.email ?? null,
        phone: input.phone ?? null,
        currentCompany: input.currentCompany ?? null,
        experienceYears: input.experienceYears ?? null,
        source: input.source ?? null,
        notes: input.notes ?? null,
        createdBy: me.id,
      })
      .returning();
    await this.audit.record(tx, { action: 'candidate.create', entityType: 'candidate', entityId: c!.id, after: { fullName: c!.fullName } });
    return c!;
  }

  async createStandalone(me: Principal, input: CandidateInput): Promise<Candidate> {
    const c = await this.db.transaction((tx) => this.create(tx, me, input));
    return toCandidate(c, viewFor(me) ?? 'desk');
  }

  async update(me: Principal, id: string, input: UpdateCandidateInput): Promise<Candidate> {
    return this.db.transaction(async (tx) => {
      const before = await this.find(tx, id);
      const { version, ...patch } = input;
      const [c] = await tx
        .update(candidates)
        .set({ ...patch, version: sql`${candidates.version} + 1` })
        .where(and(eq(candidates.id, id), eq(candidates.version, version)))
        .returning();
      if (!c) throw StaleVersion();
      await this.audit.record(tx, {
        action: 'candidate.update',
        entityType: 'candidate',
        entityId: id,
        before: Object.fromEntries(Object.keys(patch).map((k) => [k, before[k as keyof Row]])),
        after: patch,
      });
      return toCandidate(c, viewFor(me) ?? 'desk');
    });
  }

  /** Merge `sourceId` into `targetId`: moves interviews, visits and consents, then soft-deletes the source. */
  async merge(targetId: string, sourceId: string): Promise<Candidate> {
    if (targetId === sourceId) throw Conflict('INVALID_MERGE', 'Cannot merge a candidate into itself');
    return this.db.transaction(async (tx) => {
      const target = await this.find(tx, targetId);
      const source = await this.find(tx, sourceId);
      const inside = await tx
        .select({ c: visits.candidateId })
        .from(visits)
        .where(and(eq(visits.presence, 'INSIDE'), or(eq(visits.candidateId, targetId), eq(visits.candidateId, sourceId))));
      if (inside.length > 1) throw Conflict('INVALID_MERGE', 'Both records are currently checked in; check one out first');

      await tx.update(interviews).set({ candidateId: targetId }).where(eq(interviews.candidateId, sourceId));
      await tx.update(visits).set({ candidateId: targetId }).where(eq(visits.candidateId, sourceId));
      await tx.update(consents).set({ candidateId: targetId }).where(eq(consents.candidateId, sourceId));
      // Fill gaps on the target from the source; free the source's unique phone.
      await tx
        .update(candidates)
        .set({ deletedAt: new Date(), mergedIntoId: targetId, phone: null })
        .where(eq(candidates.id, sourceId));
      const [merged] = await tx
        .update(candidates)
        .set({
          email: target.email ?? source.email,
          phone: target.phone ?? source.phone,
          currentCompany: target.currentCompany ?? source.currentCompany,
          experienceYears: target.experienceYears ?? source.experienceYears,
          version: sql`${candidates.version} + 1`,
        })
        .where(eq(candidates.id, targetId))
        .returning();
      await this.audit.record(tx, { action: 'candidate.merge', entityType: 'candidate', entityId: targetId, before: { sourceId, sourceName: source.fullName }, after: { targetId } });
      return toCandidate(merged!, 'full');
    });
  }
}
