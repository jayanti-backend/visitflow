import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { ConsoleLogger, type INestApplication, RequestMethod } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { RedisStore } from 'connect-redis';
import type { NextFunction, Request, Response } from 'express';
import session from 'express-session';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { AppModule } from './app.module.js';
import { requestContext } from './common/request-context.js';
import { ENV, type Env } from './config/env.js';
import { REDIS, type RedisClient } from './infra/infra.module.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF defence for cookie sessions (OWASP "verify origin"):
 * state-changing requests must come from our own origin and carry JSON
 * (a cross-site HTML form cannot send application/json without a CORS preflight, which we never grant).
 */
export function csrfGuard(appOrigin: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (SAFE_METHODS.has(req.method)) return next();
    const origin = req.get('origin') ?? (req.get('referer') ? new URL(req.get('referer')!).origin : null);
    const hasBody = Number(req.get('content-length') ?? 0) > 0 || req.get('transfer-encoding');
    const jsonOk = !hasBody || req.is('application/json');
    if (origin !== appOrigin || !jsonOk) {
      res.status(403).json({ error: { code: 'CSRF_REJECTED', message: 'Cross-site request rejected' } });
      return;
    }
    next();
  };
}

export async function createApp(opts: { logger?: boolean } = {}): Promise<INestApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: opts.logger === false ? false : new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }),
    bodyParser: false,
  });
  const env = app.get<Env>(ENV);
  const redis = app.get<RedisClient | null>(REDIS);
  const appOrigin = new URL(env.APP_BASE_URL).origin;

  if (env.TRUST_PROXY) app.set('trust proxy', 1);
  app.disable('x-powered-by');

  // Request id + context for logs and audit rows.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.get('x-request-id');
    const requestId = incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
    res.setHeader('x-request-id', requestId);
    requestContext.run({ requestId, ip: req.ip ?? null, userAgent: req.get('user-agent') ?? null, userId: null }, next);
  });

  if (env.LOG_LEVEL !== 'silent') {
    app.use(
      pinoHttp({
        level: env.LOG_LEVEL,
        genReqId: (_req, res) => String(res.getHeader('x-request-id')),
        redact: ['req.headers.cookie', 'req.headers.authorization', 'res.headers["set-cookie"]'],
        autoLogging: { ignore: (req) => req.url === '/healthz' || req.url === '/readyz' },
      }),
    );
  }

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          mediaSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      // Camera is needed by the security desk; everything else off.
      crossOriginEmbedderPolicy: false,
    }),
  );
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    next();
  });

  app.useBodyParser('json', { limit: '256kb' });

  app.use(
    session({
      name: 'vf.sid',
      secret: env.SESSION_SECRET,
      store: redis ? new RedisStore({ client: redis, prefix: 'vf:sess:' }) : undefined,
      resave: false,
      saveUninitialized: false,
      rolling: true, // idle timeout: each request extends the session
      cookie: {
        httpOnly: true,
        secure: env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: env.SESSION_IDLE_TIMEOUT_MIN * 60_000,
        path: '/',
      },
    }),
  );

  app.use(csrfGuard(appOrigin));

  app.setGlobalPrefix('api/v1', {
    exclude: [
      { path: 'healthz', method: RequestMethod.GET },
      { path: 'readyz', method: RequestMethod.GET },
    ],
  });
  app.enableShutdownHooks();
  return app;
}
