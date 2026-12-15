import { Inject, Injectable, Logger } from '@nestjs/common';
import { type Database, candidates, interviews, visits } from '@visitflow/db';
import { and, eq, gte, isNull, lt, notExists, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { DB } from '../infra/infra.module.js';
import { MediaService } from '../media/media.module.js';
import { SettingsService } from '../settings/settings.service.js';

/**
 * Daily data-retention job (DPDP purpose limitation):
 * - photos are deleted after `photoRetentionDays`
 * - candidates with no interview/visit activity for `candidatePiiRetentionDays` are anonymised
 *   (records stay for statistics; personal fields are cleared). Candidates still inside are never touched.
 */
@Injectable()
export class RetentionJob {
  private readonly logger = new Logger(RetentionJob.name);

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly media: MediaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  async run(now = new Date()): Promise<{ photos: number; candidates: number }> {
    const photos = await this.media.purgeExpired(now);
    const s = await this.settings.get(null);
    const cutoff = new Date(now.getTime() - s.candidatePiiRetentionDays * 86_400_000);

    const stale = await this.db
      .select({ id: candidates.id })
      .from(candidates)
      .where(
        and(
          isNull(candidates.anonymizedAt),
          lt(candidates.createdAt, cutoff),
          notExists(this.db.select({ x: sql`1` }).from(interviews).where(and(eq(interviews.candidateId, candidates.id), gte(interviews.scheduledStart, cutoff)))),
          notExists(
            this.db
              .select({ x: sql`1` })
              .from(visits)
              .where(and(eq(visits.candidateId, candidates.id), sql`(${visits.checkedInAt} >= ${cutoff} OR ${visits.presence} = 'INSIDE')`)),
          ),
        ),
      )
      .limit(500);

    for (const { id } of stale) {
      await this.db.transaction(async (tx) => {
        await tx
          .update(candidates)
          .set({ fullName: 'Anonymised candidate', email: null, phone: null, currentCompany: null, notes: null, source: null, anonymizedAt: now })
          .where(eq(candidates.id, id));
        await this.audit.record(tx, { action: 'candidate.anonymize', entityType: 'candidate', entityId: id, actorUserId: null, after: { reason: 'retention' } });
      });
    }
    this.logger.log(`Retention: ${photos} photo(s) purged, ${stale.length} candidate(s) anonymised`);
    return { photos, candidates: stale.length };
  }
}
