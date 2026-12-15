import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type Database, type DbHandle } from '@visitflow/db';
import { createClient } from 'redis';
import { ENV, type Env, loadEnv } from '../config/env.js';

export const DB = Symbol('DB');
export const DB_HANDLE = Symbol('DB_HANDLE');
export const REDIS = Symbol('REDIS');

const makeRedis = (url: string) => createClient({ url });
export type RedisClient = ReturnType<typeof makeRedis>;

@Injectable()
class InfraLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(DB_HANDLE) private readonly db: DbHandle,
    @Inject(REDIS) private readonly redis: RedisClient | null,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.db.close();
    if (this.redis?.isOpen) await this.redis.quit();
  }
}

/**
 * Process-wide infrastructure: env, Postgres pool, Redis client.
 * Redis is null when SESSION_STORE=memory (tests) so the API can run without it.
 */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: () => loadEnv() },
    {
      provide: DB_HANDLE,
      inject: [ENV],
      useFactory: (env: Env) => createDb(env.DATABASE_URL, { max: env.DATABASE_POOL_MAX, applicationName: 'visitflow-api' }),
    },
    { provide: DB, inject: [DB_HANDLE], useFactory: (h: DbHandle): Database => h.db },
    {
      provide: REDIS,
      inject: [ENV],
      useFactory: async (env: Env): Promise<RedisClient | null> => {
        if (env.SESSION_STORE === 'memory') return null;
        const client = makeRedis(env.REDIS_URL);
        client.on('error', (err) => console.error('[redis]', err.message));
        await client.connect();
        return client;
      },
    },
    InfraLifecycle,
  ],
  exports: [ENV, DB, DB_HANDLE, REDIS],
})
export class InfraModule {}
