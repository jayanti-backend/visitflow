import { Global, Inject, Injectable, Logger, Module, type OnModuleDestroy } from '@nestjs/common';
import { Emitter } from '@socket.io/redis-emitter';
import { createClient } from 'redis';
import { ENV, type Env } from '../config/env.js';

export type RealtimeEvent =
  | { type: 'board.changed'; locationId: string }
  | { type: 'interviews.changed'; locationId: string; interviewId?: string }
  | { type: 'notification.new'; id: string; title: string; body: string }
  | { type: 'eod.changed'; locationId: string };

/** Socket.IO room names. Clients are joined to these on connect (see realtime.gateway.ts). */
export const rooms = {
  user: (id: string) => `user:${id}`,
  location: (id: string) => `loc:${id}`,
};

/**
 * Publishes realtime events through Redis so both the API and the worker can push to
 * browsers connected to any API instance. No-op when Redis is not configured (tests).
 */
@Injectable()
export class RealtimeService implements OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private emitter: Emitter | null = null;
  private client: ReturnType<typeof createClient> | null = null;
  private ready: Promise<void> | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  private init() {
    if (this.env.SESSION_STORE === 'memory') return null;
    this.ready ??= (async () => {
      this.client = createClient({ url: this.env.REDIS_URL });
      this.client.on('error', (e) => this.logger.warn(e.message));
      await this.client.connect();
      this.emitter = new Emitter(this.client);
    })();
    return this.ready;
  }

  async emit(room: string, event: RealtimeEvent): Promise<void> {
    try {
      const ready = this.init();
      if (!ready) return;
      await ready;
      this.emitter!.to(room).emit('event', event);
    } catch (err) {
      // Realtime is best-effort; the UI also refetches periodically.
      this.logger.warn(`realtime emit failed: ${(err as Error).message}`);
    }
  }

  async onModuleDestroy() {
    if (this.client?.isOpen) await this.client.quit();
  }
}

@Global()
@Module({ providers: [RealtimeService], exports: [RealtimeService] })
export class RealtimeModule {}
