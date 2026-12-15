import { Inject, Injectable } from '@nestjs/common';
import { type PatchSettingsInput, SystemSettings } from '@visitflow/contracts';
import { type Database, systemSettings } from '@visitflow/db';
import { DEFAULT_SETTINGS, SETTING_KEYS, type SettingKey, type SystemSettings as Settings } from '@visitflow/domain';
import { eq, isNull, or } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { DB } from '../infra/infra.module.js';

/**
 * Effective settings = defaults <- global rows <- location rows.
 * Cached briefly in-process; writes invalidate. Worker processes rely on the short TTL.
 */
@Injectable()
export class SettingsService {
  private cache = new Map<string, { at: number; value: Settings }>();
  private static readonly TTL_MS = 30_000;

  constructor(
    @Inject(DB) private readonly db: Database,
    private readonly audit: AuditService,
  ) {}

  async get(locationId: string | null = null): Promise<Settings> {
    const key = locationId ?? 'global';
    const hit = this.cache.get(key);
    if (hit && Date.now() - hit.at < SettingsService.TTL_MS) return hit.value;

    const rows = await this.db
      .select()
      .from(systemSettings)
      .where(locationId ? or(isNull(systemSettings.locationId), eq(systemSettings.locationId, locationId)) : isNull(systemSettings.locationId));
    const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    for (const scope of [null, locationId]) {
      for (const r of rows) if (r.locationId === scope && SETTING_KEYS.includes(r.key as SettingKey)) merged[r.key] = r.value;
    }
    // Stored values were validated on write; re-parse to fall back to defaults if a row is somehow invalid.
    const parsed = SystemSettings.safeParse(merged);
    const value = parsed.success ? parsed.data : DEFAULT_SETTINGS;
    this.cache.set(key, { at: Date.now(), value });
    return value;
  }

  async patchGlobal(patch: PatchSettingsInput): Promise<Settings> {
    const before = await this.get(null);
    const next = SystemSettings.parse({ ...before, ...patch });
    await this.db.transaction(async (tx) => {
      for (const k of Object.keys(patch) as SettingKey[]) {
        await tx
          .insert(systemSettings)
          .values({ key: k, locationId: null, value: next[k] })
          .onConflictDoUpdate({ target: [systemSettings.key, systemSettings.locationId], set: { value: next[k], updatedAt: new Date() } });
      }
      await this.audit.record(tx, { action: 'settings.update', entityType: 'settings', entityId: 'global', before: pick(before, patch), after: pick(next, patch) });
    });
    this.cache.clear();
    return next;
  }
}

function pick(s: Settings, patch: PatchSettingsInput): Partial<Settings> {
  return Object.fromEntries(Object.keys(patch).map((k) => [k, s[k as SettingKey]]));
}
