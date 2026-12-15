import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { InboxQuery } from '@visitflow/contracts';
import { type Database, candidates, interviewPanelists, interviews, notifications, rolePermissions, userRoles, users } from '@visitflow/db';
import type { Permission } from '@visitflow/domain';
import { Queue, createNodeRedisClient } from 'bullmq';
import { and, desc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { createClient } from 'redis';
import { decodeCursor, toPage } from '../common/pagination.js';
import { ENV, type Env } from '../config/env.js';
import { DB } from '../infra/infra.module.js';
import { RealtimeService, rooms } from '../realtime/realtime.js';
import { EmailChannel, SmsChannel } from './channels.js';

export const NOTIFICATION_QUEUE = 'notifications';

export type Channel = 'IN_APP' | 'EMAIL' | 'SMS';

export interface NewNotification {
  dedupeKey: string;
  type: string;
  channel: Channel;
  recipientUserId?: string | null;
  recipientContact?: string | null;
  title: string;
  body: string;
  payload?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService implements OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private queue: Queue | null = null;

  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly realtime: RealtimeService,
    private readonly email: EmailChannel,
    private readonly sms: SmsChannel,
  ) {}

  private getQueue(): Queue | null {
    if (this.env.SESSION_STORE === 'memory') return null;
    this.queue ??= new Queue(NOTIFICATION_QUEUE, { connection: createNodeRedisClient(createClient({ url: this.env.REDIS_URL })) });
    return this.queue;
  }

  /**
   * Insert notifications idempotently (dedupe_key) and dispatch the newly created ones.
   * In-app messages are delivered immediately via realtime; email/SMS go through the retrying queue.
   */
  async send(items: NewNotification[]): Promise<number> {
    const valid = items.filter((n) => n.recipientUserId || n.recipientContact);
    if (!valid.length) return 0;
    const created = await this.db
      .insert(notifications)
      .values(
        valid.map((n) => ({
          dedupeKey: n.dedupeKey,
          type: n.type,
          channel: n.channel,
          recipientUserId: n.recipientUserId ?? null,
          recipientContact: n.recipientContact ?? null,
          title: n.title,
          body: n.body,
          payload: n.payload ?? {},
          status: n.channel === 'IN_APP' ? ('SENT' as const) : ('PENDING' as const),
          sentAt: n.channel === 'IN_APP' ? new Date() : null,
        })),
      )
      .onConflictDoNothing({ target: notifications.dedupeKey })
      .returning();

    for (const n of created) {
      if (n.channel === 'IN_APP' && n.recipientUserId) {
        await this.realtime.emit(rooms.user(n.recipientUserId), { type: 'notification.new', id: n.id, title: n.title, body: n.body });
        continue;
      }
      const q = this.getQueue();
      if (q) {
        await q.add('deliver', { id: n.id }, { jobId: n.id, attempts: 5, backoff: { type: 'exponential', delay: 30_000 }, removeOnComplete: 1000, removeOnFail: 5000 });
      } else {
        await this.deliver(n.id).catch((e: Error) => this.logger.warn(e.message));
      }
    }
    return created.length;
  }

  /** Deliver one email/SMS notification. Throws on failure so the queue retries. */
  async deliver(id: string, finalAttempt = true): Promise<void> {
    const [n] = await this.db.select().from(notifications).where(eq(notifications.id, id));
    if (!n || n.status === 'SENT' || n.status === 'SKIPPED') return;
    let to = n.recipientContact;
    if (!to && n.recipientUserId) {
      const [u] = await this.db.select().from(users).where(eq(users.id, n.recipientUserId));
      if (!u || u.status !== 'ACTIVE') {
        await this.db.update(notifications).set({ status: 'SKIPPED', lastError: 'Recipient inactive' }).where(eq(notifications.id, id));
        return;
      }
      to = n.channel === 'SMS' ? u.phone : u.email;
    }
    if (!to) {
      await this.db.update(notifications).set({ status: 'SKIPPED', lastError: 'No contact details' }).where(eq(notifications.id, id));
      return;
    }
    try {
      if (n.channel === 'EMAIL') await this.email.send({ to, subject: n.title, text: n.body });
      else if (n.channel === 'SMS') await this.sms.send(to, n.body, n.type);
      await this.db.update(notifications).set({ status: 'SENT', sentAt: new Date(), attempts: sql`${notifications.attempts} + 1` }).where(eq(notifications.id, id));
    } catch (err) {
      await this.db
        .update(notifications)
        .set({ status: finalAttempt ? 'FAILED' : 'PENDING', lastError: (err as Error).message.slice(0, 500), attempts: sql`${notifications.attempts} + 1` })
        .where(eq(notifications.id, id));
      throw err;
    }
  }

  // ------------------------------------------------------------- inbox

  async inbox(userId: string, q: InboxQuery) {
    const where = [eq(notifications.recipientUserId, userId), eq(notifications.channel, 'IN_APP')];
    if (q.unreadOnly) where.push(isNull(notifications.readAt));
    const cursor = decodeCursor<[string]>(q.cursor, 1);
    if (cursor) where.push(lt(notifications.id, cursor[0]));
    const rows = await this.db
      .select()
      .from(notifications)
      .where(and(...where))
      .orderBy(desc(notifications.id))
      .limit(q.limit + 1);
    const [{ unread } = { unread: 0 }] = await this.db
      .select({ unread: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.recipientUserId, userId), eq(notifications.channel, 'IN_APP'), isNull(notifications.readAt)));
    return {
      ...toPage(
        rows,
        q.limit,
        (n) => ({ id: n.id, type: n.type, title: n.title, body: n.body, payload: n.payload, createdAt: n.createdAt.toISOString(), readAt: n.readAt?.toISOString() ?? null }),
        (n) => [n.id],
      ),
      unread,
    };
  }

  async markRead(userId: string, id: string | 'all') {
    await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(and(eq(notifications.recipientUserId, userId), isNull(notifications.readAt), id === 'all' ? undefined : eq(notifications.id, id)));
  }

  // -------------------------------------------------------- recipients

  async panelistsOf(interviewIds: string[]): Promise<Array<{ userId: string; name: string; interviewId: string }>> {
    if (!interviewIds.length) return [];
    return this.db
      .select({ userId: users.id, name: users.name, interviewId: interviewPanelists.interviewId })
      .from(interviewPanelists)
      .innerJoin(users, eq(users.id, interviewPanelists.userId))
      .where(and(inArray(interviewPanelists.interviewId, interviewIds), eq(users.status, 'ACTIVE')));
  }

  async ownersOf(interviewIds: string[]): Promise<string[]> {
    if (!interviewIds.length) return [];
    const rows = await this.db.selectDistinct({ id: interviews.ownerId }).from(interviews).where(inArray(interviews.id, interviewIds));
    return rows.map((r) => r.id).filter((x): x is string => !!x);
  }

  /** Active users holding `permission` whose home location is `locationId` (or unset = all sites). */
  async usersWithPermission(permission: Permission, locationId: string): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ id: users.id })
      .from(users)
      .innerJoin(userRoles, eq(userRoles.userId, users.id))
      .innerJoin(rolePermissions, eq(rolePermissions.roleId, userRoles.roleId))
      .where(
        and(
          eq(users.status, 'ACTIVE'),
          eq(rolePermissions.permissionCode, permission),
          or(isNull(users.homeLocationId), eq(users.homeLocationId, locationId)),
        ),
      );
    return rows.map((r) => r.id);
  }

  async candidateContact(candidateId: string) {
    const [c] = await this.db.select().from(candidates).where(eq(candidates.id, candidateId));
    return c ? { name: c.fullName, email: c.email, phone: c.phone } : null;
  }

  async onModuleDestroy() {
    await this.queue?.close();
  }
}
