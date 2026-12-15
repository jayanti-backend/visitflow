import { Inject, Injectable, Logger } from '@nestjs/common';
import * as oidc from 'openid-client';
import { ENV, type Env, oidcEnabled } from '../config/env.js';

export interface OidcIdentity {
  subject: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  hostedDomain: string | null;
}

/** Thin wrapper over openid-client v6: Authorization Code + PKCE, state and nonce checks. */
@Injectable()
export class OidcService {
  private readonly logger = new Logger(OidcService.name);
  private config: Promise<oidc.Configuration> | null = null;

  constructor(@Inject(ENV) private readonly env: Env) {}

  get enabled(): boolean {
    return oidcEnabled(this.env);
  }

  get redirectUri(): string {
    return new URL('/api/v1/auth/callback', this.env.APP_BASE_URL).toString();
  }

  private getConfig(): Promise<oidc.Configuration> {
    // Discovery is cached; reset on failure so a transient IdP outage is retried.
    this.config ??= oidc
      .discovery(new URL(this.env.OIDC_ISSUER_URL), this.env.OIDC_CLIENT_ID, this.env.OIDC_CLIENT_SECRET)
      .catch((err: unknown) => {
        this.config = null;
        this.logger.error({ err }, 'OIDC discovery failed');
        throw err;
      });
    return this.config;
  }

  async beginLogin(): Promise<{ url: string; state: string; nonce: string; codeVerifier: string }> {
    const config = await this.getConfig();
    const codeVerifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const params: Record<string, string> = {
      redirect_uri: this.redirectUri,
      scope: 'openid email profile',
      code_challenge: await oidc.calculatePKCECodeChallenge(codeVerifier),
      code_challenge_method: 'S256',
      state,
      nonce,
      prompt: 'select_account',
    };
    // Google Workspace: pre-select the company domain in the account chooser.
    if (this.env.OIDC_ALLOWED_EMAIL_DOMAIN) params.hd = this.env.OIDC_ALLOWED_EMAIL_DOMAIN;
    const url = oidc.buildAuthorizationUrl(config, params);
    return { url: url.toString(), state, nonce, codeVerifier };
  }

  async completeLogin(callbackUrl: URL, expected: { state: string; nonce: string; codeVerifier: string }): Promise<OidcIdentity> {
    const config = await this.getConfig();
    const tokens = await oidc.authorizationCodeGrant(config, callbackUrl, {
      pkceCodeVerifier: expected.codeVerifier,
      expectedState: expected.state,
      expectedNonce: expected.nonce,
      idTokenExpected: true,
    });
    const claims = tokens.claims();
    if (!claims) throw new Error('No ID token claims');
    return {
      subject: claims.sub,
      email: String(claims.email ?? '').toLowerCase(),
      emailVerified: claims.email_verified === true,
      name: typeof claims.name === 'string' ? claims.name : null,
      hostedDomain: typeof claims.hd === 'string' ? claims.hd : null,
    };
  }
}
