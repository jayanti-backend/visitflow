import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    APP_BASE_URL: z.url(),
    API_PORT: z.coerce.number().int().default(3000),
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    TRUST_PROXY: bool,

    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_MAX: z.coerce.number().int().default(10),
    REDIS_URL: z.string().default('redis://localhost:6379'),

    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
    SESSION_IDLE_TIMEOUT_MIN: z.coerce.number().int().min(5).default(480),
    /** `memory` is for automated tests only; refused in production. */
    SESSION_STORE: z.enum(['redis', 'memory']).default('redis'),

    OIDC_ISSUER_URL: z.string().optional().default(''),
    OIDC_CLIENT_ID: z.string().optional().default(''),
    OIDC_CLIENT_SECRET: z.string().optional().default(''),
    OIDC_ALLOWED_EMAIL_DOMAIN: z.string().optional().default(''),

    DEV_LOGIN_ENABLED: bool,

    /** Built SPA to serve from the API (production). Empty = API only (dev uses the Vite server). */
    WEB_DIST_DIR: z.string().default(''),

    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    MEDIA_DIR: z.string().default('./.data/media'),
    S3_BUCKET: z.string().default(''),
    S3_REGION: z.string().default('ap-south-1'),
    S3_ENDPOINT: z.string().optional(),

    /** smtp(s)://user:pass@host:port — empty = log emails to stdout (dev). */
    SMTP_URL: z.string().default(''),
    EMAIL_FROM: z.string().default('VisitFlow <no-reply@localhost>'),
    /** log = print SMS to stdout (dev); webhook = POST to an SMS gateway (DLT-registered templates). */
    SMS_DRIVER: z.enum(['log', 'webhook']).default('log'),
    SMS_WEBHOOK_URL: z.string().default(''),
    SMS_WEBHOOK_TOKEN: z.string().default(''),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      if (env.DEV_LOGIN_ENABLED) ctx.addIssue({ code: 'custom', path: ['DEV_LOGIN_ENABLED'], message: 'Dev login cannot be enabled in production' });
      if (env.SESSION_STORE !== 'redis') ctx.addIssue({ code: 'custom', path: ['SESSION_STORE'], message: 'Production requires the redis session store' });
      if (!env.OIDC_ISSUER_URL || !env.OIDC_CLIENT_ID || !env.OIDC_CLIENT_SECRET)
        ctx.addIssue({ code: 'custom', path: ['OIDC_ISSUER_URL'], message: 'OIDC must be configured in production' });
      if (env.STORAGE_DRIVER !== 's3' || !env.S3_BUCKET)
        ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'Production requires S3 storage (STORAGE_DRIVER=s3, S3_BUCKET)' });
      if (!env.SMTP_URL) ctx.addIssue({ code: 'custom', path: ['SMTP_URL'], message: 'Production requires SMTP_URL' });
      if (!env.APP_BASE_URL.startsWith('https://'))
        ctx.addIssue({ code: 'custom', path: ['APP_BASE_URL'], message: 'APP_BASE_URL must be https in production (camera access needs a secure context)' });
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${lines}`);
  }
  return parsed.data;
}

export const ENV = Symbol('ENV');

export const oidcEnabled = (env: Env) => Boolean(env.OIDC_ISSUER_URL && env.OIDC_CLIENT_ID && env.OIDC_CLIENT_SECRET);
