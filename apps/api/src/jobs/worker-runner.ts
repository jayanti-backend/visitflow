import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown } from '@nestjs/common';
import { Queue, Worker, createNodeRedisClient } from 'bullmq';
import { createClient } from 'redis';
import { ENV, type Env } from '../config/env.js';
import { NOTIFICATION_QUEUE, NotificationsService } from '../notifications/notifications.service.js';
import { RetentionJob } from './retention.js';
import { OutboxRelay, Scanner } from './scanner.js';

const SCHEDULER_QUEUE = 'scheduler';

/**
 * Wires the background jobs:
 * - outbox relay: polled every 2s (low latency for arrival notifications)
 * - scanner: BullMQ job scheduler, every minute (one run cluster-wide)
 * - retention: BullMQ job scheduler, daily 02:30 UTC
 * - notification delivery: BullMQ worker with retries/backoff
 */
@Injectable()
export class WorkerRunner implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger('Worker');
  private workers: Worker[] = [];
  private schedulerQueue: Queue | null = null;
  private relayTimer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(
    @Inject(ENV) private readonly env: Env,
    private readonly relay: OutboxRelay,
    private readonly scanner: Scanner,
    private readonly retention: RetentionJob,
    private readonly notifications: NotificationsService,
  ) {}

  private conn() {
    return createNodeRedisClient(createClient({ url: this.env.REDIS_URL }));
  }

  async onApplicationBootstrap() {
    this.schedulerQueue = new Queue(SCHEDULER_QUEUE, { connection: this.conn() });
    await this.schedulerQueue.upsertJobScheduler('tick', { every: 60_000 }, { name: 'tick' });
    await this.schedulerQueue.upsertJobScheduler('retention', { pattern: '30 2 * * *', tz: 'UTC' }, { name: 'retention' });

    this.workers.push(
      new Worker(
        SCHEDULER_QUEUE,
        async (job) => {
          if (job.name === 'tick') await this.scanner.tick();
          if (job.name === 'retention') await this.retention.run();
        },
        { connection: this.conn(), concurrency: 1 },
      ),
      new Worker(
        NOTIFICATION_QUEUE,
        async (job) => {
          const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
          await this.notifications.deliver((job.data as { id: string }).id, final);
        },
        { connection: this.conn(), concurrency: 5 },
      ),
    );
    for (const w of this.workers) w.on('failed', (job, err) => this.logger.warn(`job ${job?.name} ${job?.id} failed: ${err.message}`));

    const loop = async () => {
      if (this.stopping) return;
      try {
        while ((await this.relay.drain()) > 0) {
          /* keep draining */
        }
      } catch (err) {
        this.logger.error({ err }, 'outbox relay error');
      }
      this.relayTimer = setTimeout(loop, 2_000);
    };
    void loop();
    this.logger.log('Worker running: outbox relay, minute scanner, notification delivery, retention');
  }

  async onApplicationShutdown() {
    this.stopping = true;
    if (this.relayTimer) clearTimeout(this.relayTimer);
    await Promise.all(this.workers.map((w) => w.close()));
    await this.schedulerQueue?.close();
  }
}
