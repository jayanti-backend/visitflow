import { Body, Controller, Get, HttpCode, HttpStatus, Inject, Logger, Post, Query, Req, Res } from '@nestjs/common';
import { DevLoginInput, type Me } from '@visitflow/contracts';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/errors.js';
import { zod } from '../common/zod.pipe.js';
import { ENV, type Env } from '../config/env.js';
import { DB } from '../infra/infra.module.js';
import type { Database } from '@visitflow/db';
import { AuthService } from './auth.service.js';
import { OidcService } from './oidc.service.js';
import { CurrentUser, type Principal, Public } from './principal.js';

/** Only same-origin relative paths are allowed as post-login redirects (no open redirect). */
function safeReturnTo(v: unknown): string {
  return typeof v === 'string' && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/\\') ? v : '/';
}

/** Regenerate the session id on login to prevent session fixation. */
function establishSession(req: Request, userId: string): Promise<void> {
  return new Promise((resolve, reject) =>
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save((e) => (e ? reject(e) : resolve()));
    }),
  );
}

@Controller('auth')
export class AuthController {
  private readonly logger = new Logger(AuthController.name);

  constructor(
    private readonly oidc: OidcService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
    @Inject(DB) private readonly db: Database,
  ) {}

  /** Tells the login page which methods to show. */
  @Public()
  @Get('methods')
  methods() {
    return { sso: this.oidc.enabled, dev: this.env.DEV_LOGIN_ENABLED && this.env.NODE_ENV !== 'production' };
  }

  @Public()
  @Get('login')
  async login(@Req() req: Request, @Res() res: Response, @Query('returnTo') returnTo?: string) {
    if (!this.oidc.enabled) throw new AppError(HttpStatus.NOT_FOUND, 'SSO_NOT_CONFIGURED', 'SSO is not configured');
    const { url, state, nonce, codeVerifier } = await this.oidc.beginLogin();
    req.session.oidc = { state, nonce, codeVerifier, returnTo: safeReturnTo(returnTo) };
    req.session.save(() => res.redirect(url));
  }

  @Public()
  @Get('callback')
  async callback(@Req() req: Request, @Res() res: Response) {
    const pending = req.session.oidc;
    const fail = (reason: string) => res.redirect(`/login?error=${encodeURIComponent(reason)}`);
    if (!pending) return fail('Your sign-in session expired. Please try again.');
    try {
      const callbackUrl = new URL(req.originalUrl, this.env.APP_BASE_URL);
      const identity = await this.oidc.completeLogin(callbackUrl, pending);
      const userId = await this.auth.resolveSsoUser(identity);
      await establishSession(req, userId);
      return res.redirect(pending.returnTo);
    } catch (err) {
      if (err instanceof AppError) return fail(err.message);
      this.logger.warn({ err }, 'OIDC callback failed');
      return fail('Sign-in failed. Please try again.');
    }
  }

  @Public()
  @Post('dev-login')
  @HttpCode(204)
  async devLogin(@Req() req: Request, @Body(zod(DevLoginInput)) body: z.infer<typeof DevLoginInput>) {
    if (!this.env.DEV_LOGIN_ENABLED || this.env.NODE_ENV === 'production') {
      throw new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Not found');
    }
    const userId = await this.auth.resolveDevUser(body.email);
    await establishSession(req, userId);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response, @CurrentUser() me: Principal) {
    await this.audit.record(this.db, { action: 'auth.logout', entityType: 'user', entityId: me.id });
    await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
    res.clearCookie('vf.sid', { path: '/' });
  }

  @Get('me')
  me(@CurrentUser() me: Principal): Me {
    return {
      id: me.id,
      email: me.email,
      name: me.name,
      roles: me.roles,
      permissions: [...me.permissions].sort(),
      homeLocationId: me.homeLocationId,
    };
  }
}
