import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { type Database, users } from '@visitflow/db';
import { eq, sql } from 'drizzle-orm';
import { AuditService } from '../audit/audit.service.js';
import { AppError } from '../common/errors.js';
import { ENV, type Env } from '../config/env.js';
import { DB } from '../infra/infra.module.js';
import type { OidcIdentity } from './oidc.service.js';

const denied = (reason: string) => new AppError(HttpStatus.FORBIDDEN, 'LOGIN_DENIED', reason);

/**
 * Login policy:
 * - No self sign-up. An admin must create the user first (by email).
 * - First SSO login binds the IdP subject to the user; later logins match on subject.
 * - Email must be verified by the IdP and, if configured, belong to the company domain.
 * - Disabled users cannot log in.
 */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Database,
    @Inject(ENV) private readonly env: Env,
    private readonly audit: AuditService,
  ) {}

  async resolveSsoUser(identity: OidcIdentity): Promise<string> {
    if (!identity.emailVerified) throw denied('Your email address is not verified by the identity provider');
    const domain = this.env.OIDC_ALLOWED_EMAIL_DOMAIN.toLowerCase();
    if (domain && !identity.email.endsWith(`@${domain}`)) throw denied('Please sign in with your company account');

    return this.db.transaction(async (tx) => {
      let [user] = await tx.select().from(users).where(eq(users.idpSubject, identity.subject));
      if (!user) {
        [user] = await tx
          .select()
          .from(users)
          .where(sql`lower(${users.email}) = ${identity.email}`)
          .for('update');
        if (!user) {
          await this.audit.record(tx, { action: 'auth.login.denied', entityType: 'user', after: { email: identity.email, reason: 'not_provisioned' }, actorUserId: null });
          throw denied('You do not have access yet. Ask an administrator to add you.');
        }
        if (user.idpSubject && user.idpSubject !== identity.subject) throw denied('This account is linked to a different identity');
      }
      if (user.status !== 'ACTIVE') throw denied('Your account is disabled');

      await tx
        .update(users)
        .set({ idpSubject: identity.subject, lastLoginAt: new Date(), name: user.name || identity.name || user.email })
        .where(eq(users.id, user.id));
      await this.audit.record(tx, { action: 'auth.login', entityType: 'user', entityId: user.id, actorUserId: user.id, after: { method: 'sso' } });
      return user.id;
    });
  }

  /** Development only (guarded by env + controller). Logs in as an existing active user by email. */
  async resolveDevUser(email: string): Promise<string> {
    const [user] = await this.db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${email.toLowerCase()}`);
    if (!user || user.status !== 'ACTIVE') throw denied('No active user with that email');
    await this.db.transaction(async (tx) => {
      await tx.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await this.audit.record(tx, { action: 'auth.login', entityType: 'user', entityId: user.id, actorUserId: user.id, after: { method: 'dev' } });
    });
    return user.id;
  }
}
