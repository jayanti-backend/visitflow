import { Controller, Get, HttpStatus, Inject, Module, Res } from '@nestjs/common';
import type { Database } from '@visitflow/db';
import { sql } from 'drizzle-orm';
import type { Response } from 'express';
import { Public } from '../auth/principal.js';
import { DB, REDIS, type RedisClient } from '../infra/infra.module.js';

@Controller()
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(REDIS) private readonly redis: RedisClient | null,
  ) {}

  /** Liveness: the process is up. No dependency checks (avoid restart storms when the DB blips). */
  @Public()
  @Get('healthz')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: can serve traffic. */
  @Public()
  @Get('readyz')
  async ready(@Res({ passthrough: true }) res: Response) {
    const checks: Record<string, 'ok' | 'fail' | 'skipped'> = {};
    try {
      await this.db.execute(sql`select 1`);
      checks.db = 'ok';
    } catch {
      checks.db = 'fail';
    }
    if (!this.redis) checks.redis = 'skipped';
    else {
      try {
        await this.redis.ping();
        checks.redis = 'ok';
      } catch {
        checks.redis = 'fail';
      }
    }
    const ok = Object.values(checks).every((v) => v !== 'fail');
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ok ? 'ok' : 'degraded', checks };
  }
}

@Module({ controllers: [HealthController] })
export class HealthModule {}
