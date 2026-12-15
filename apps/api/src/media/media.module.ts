import { createHash } from 'node:crypto';
import { Controller, Get, Global, HttpStatus, Inject, Injectable, Module, Param, ParseUUIDPipe, Post, Req, Res } from '@nestjs/common';
import { type Database, mediaFiles, uuidv7, visits } from '@visitflow/db';
import { and, eq, isNull } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { AuditService } from '../audit/audit.service.js';
import { CurrentUser, type Principal, RequireAnyPermission, RequirePermissions } from '../auth/principal.js';
import { CandidatesService } from '../candidates/candidates.service.js';
import { AppError, NotFound } from '../common/errors.js';
import { ENV, type Env } from '../config/env.js';
import { DB } from '../infra/infra.module.js';
import { SettingsService } from '../settings/settings.service.js';
import { sniffImage, stripJpegMetadata } from './image.js';
import { createStorage, type ObjectStorage, STORAGE } from './storage.js';

export const MAX_PHOTO_BYTES = 2 * 1024 * 1024;

@Injectable()
export class MediaService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(STORAGE) private readonly storage: ObjectStorage,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly candidates: CandidatesService,
  ) {}

  async uploadPhoto(me: Principal, body: unknown) {
    if (!Buffer.isBuffer(body) || body.length === 0) throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, 'EMPTY_UPLOAD', 'No image received');
    if (body.length > MAX_PHOTO_BYTES) throw new AppError(HttpStatus.PAYLOAD_TOO_LARGE, 'TOO_LARGE', 'Photo must be under 2 MB');
    const mime = sniffImage(body);
    if (!mime) throw new AppError(HttpStatus.UNSUPPORTED_MEDIA_TYPE, 'UNSUPPORTED_MEDIA', 'Only JPEG, PNG or WebP images are accepted');
    const clean = mime === 'image/jpeg' ? stripJpegMetadata(body) : body;
    const s = await this.settings.get(null);
    const id = uuidv7();
    const key = `photos/${new Date().toISOString().slice(0, 7)}/${id}`;
    await this.storage.put(key, clean, mime);
    await this.db.insert(mediaFiles).values({
      id,
      storageKey: key,
      mime,
      bytes: clean.length,
      sha256: createHash('sha256').update(clean).digest('hex'),
      purpose: 'candidate_photo',
      capturedBy: me.id,
      expiresAt: new Date(Date.now() + s.photoRetentionDays * 86_400_000),
    });
    return { id, bytes: clean.length };
  }

  /** Serve a candidate photo after a row-level access check. Every view is audited (PII access log). */
  async readPhoto(me: Principal, mediaId: string) {
    const [m] = await this.db.select().from(mediaFiles).where(and(eq(mediaFiles.id, mediaId), isNull(mediaFiles.deletedAt)));
    if (!m) throw NotFound('Photo');
    const [v] = await this.db.select({ candidateId: visits.candidateId }).from(visits).where(eq(visits.photoMediaId, mediaId)).limit(1);
    if (v) await this.candidates.assertCanView(me, v.candidateId);
    else if (m.capturedBy !== me.id) throw NotFound('Photo'); // unattached upload: only its uploader (check-in preview)
    const data = await this.storage.get(m.storageKey);
    await this.audit.record(this.db, { action: 'candidate.photo.view', entityType: 'media', entityId: mediaId, after: { candidateId: v?.candidateId ?? null } });
    return { data, mime: m.mime };
  }

  /** Retention: purge expired photos (file + mark row). Called by the worker daily. */
  async purgeExpired(now = new Date()): Promise<number> {
    const rows = await this.db.select().from(mediaFiles).where(isNull(mediaFiles.deletedAt));
    let n = 0;
    for (const m of rows) {
      if (!m.expiresAt || m.expiresAt > now) continue;
      await this.storage.delete(m.storageKey);
      await this.db.update(mediaFiles).set({ deletedAt: now }).where(eq(mediaFiles.id, m.id));
      n++;
    }
    return n;
  }
}

@Controller('media')
export class MediaController {
  constructor(private readonly media: MediaService) {}

  /** Raw image body (image/jpeg|png|webp). The SPA sends the camera capture directly. */
  @Post('photos')
  @RequirePermissions('visit:checkin')
  upload(@CurrentUser() me: Principal, @Req() req: Request) {
    return this.media.uploadPhoto(me, req.body);
  }

  @Get('photos/:id')
  @RequireAnyPermission('candidate:read', 'candidate:read_desk', 'candidate:read_assigned')
  async read(@CurrentUser() me: Principal, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const { data, mime } = await this.media.readPhoto(me, id);
    res.setHeader('Content-Type', mime);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(data);
  }
}

@Global()
@Module({
  controllers: [MediaController],
  providers: [MediaService, { provide: STORAGE, inject: [ENV], useFactory: (env: Env) => createStorage(env) }],
  exports: [MediaService, STORAGE],
})
export class MediaModule {}
