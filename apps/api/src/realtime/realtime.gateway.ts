import type { Server as HttpServer } from 'node:http';
import type { INestApplication } from '@nestjs/common';
import { createAdapter } from '@socket.io/redis-adapter';
import type { RequestHandler } from 'express';
import { createClient } from 'redis';
import { Server } from 'socket.io';
import { PrincipalService } from '../auth/principal.service.js';
import type { Env } from '../config/env.js';
import { rooms } from './realtime.js';

/**
 * Attach Socket.IO to the HTTP server. Auth reuses the express-session cookie,
 * so only signed-in, active users connect; each joins its user room and location room.
 * Clients never send data over the socket: it is a one-way "something changed" channel.
 */
export async function attachRealtime(app: INestApplication, env: Env, sessionMiddleware: RequestHandler): Promise<Server> {
  const io = new Server(app.getHttpServer() as HttpServer, {
    path: '/api/v1/socket',
    serveClient: false,
    cors: { origin: new URL(env.APP_BASE_URL).origin, credentials: true },
  });

  if (env.SESSION_STORE !== 'memory') {
    const pub = createClient({ url: env.REDIS_URL });
    const sub = pub.duplicate();
    await Promise.all([pub.connect(), sub.connect()]);
    io.adapter(createAdapter(pub, sub));
  }

  io.engine.use(sessionMiddleware);
  const principals = app.get(PrincipalService);

  io.use(async (socket, next) => {
    const req = socket.request as unknown as { session?: { userId?: string } };
    const userId = req.session?.userId;
    const p = userId ? await principals.load(userId) : null;
    if (!p) return next(new Error('unauthenticated'));
    socket.data.userId = p.id;
    socket.data.locationId = p.homeLocationId;
    next();
  });

  io.on('connection', (socket) => {
    void socket.join(rooms.user(socket.data.userId as string));
    // Location is chosen client-side when users switch sites; validated as a UUID only (no data is sent on it).
    const loc = (socket.handshake.auth?.locationId as string | undefined) ?? (socket.data.locationId as string | null);
    if (loc && /^[0-9a-f-]{36}$/i.test(loc)) void socket.join(rooms.location(loc));
  });
  return io;
}
