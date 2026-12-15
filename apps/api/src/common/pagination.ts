import { Unprocessable } from './errors.js';

/** Opaque keyset cursor: base64url(JSON). Clients pass it back unchanged. */
export function encodeCursor(values: unknown[]): string {
  return Buffer.from(JSON.stringify(values)).toString('base64url');
}

export function decodeCursor<T extends unknown[]>(cursor: string | undefined, arity: number): T | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    if (Array.isArray(v) && v.length === arity) return v as T;
  } catch {
    // fall through
  }
  throw Unprocessable('INVALID_CURSOR', 'Invalid pagination cursor');
}

/** Fetch limit+1 rows; returns the page and the next cursor. */
export function toPage<R, I>(rows: R[], limit: number, map: (r: R) => I, cursorOf: (r: R) => unknown[]) {
  const hasMore = rows.length > limit;
  const slice = hasMore ? rows.slice(0, limit) : rows;
  return {
    items: slice.map(map),
    nextCursor: hasMore ? encodeCursor(cursorOf(slice[slice.length - 1]!)) : null,
  };
}
