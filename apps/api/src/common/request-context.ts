import { AsyncLocalStorage } from 'node:async_hooks';

export interface RequestContext {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  userId: string | null;
}

const als = new AsyncLocalStorage<RequestContext>();

export const requestContext = {
  run<T>(ctx: RequestContext, fn: () => T): T {
    return als.run(ctx, fn);
  },
  get(): RequestContext | undefined {
    return als.getStore();
  },
  setUser(userId: string | null): void {
    const ctx = als.getStore();
    if (ctx) ctx.userId = userId;
  },
};
