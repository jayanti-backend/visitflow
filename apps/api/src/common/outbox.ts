import { type DbOrTx, outboxEvents } from '@visitflow/db';

export type DomainEventType =
  | 'visit.checked_in'
  | 'visit.checked_out'
  | 'visit.updated'
  | 'interview.scheduled'
  | 'interview.changed'
  | 'interview.cancelled'
  | 'interview.started'
  | 'interview.completed'
  | 'eod.generated'
  | 'eod.item_unreachable';

/**
 * Record a domain event in the SAME transaction as the state change.
 * The worker's outbox relay turns it into notifications + realtime pushes, so an
 * event is never lost (crash after commit) and never emitted for a rolled-back change.
 */
export async function emitEvent(
  tx: DbOrTx,
  type: DomainEventType,
  aggregate: { type: string; id: string },
  payload: Record<string, unknown>,
): Promise<void> {
  await tx.insert(outboxEvents).values({ type, aggregateType: aggregate.type, aggregateId: aggregate.id, payload });
}
