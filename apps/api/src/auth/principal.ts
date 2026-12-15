import { createParamDecorator, type ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission, Role } from '@visitflow/domain';
import type { Request } from 'express';

/** The authenticated user for this request, resolved fresh from the DB (so revocations apply immediately). */
export interface Principal {
  id: string;
  email: string;
  name: string;
  roles: Role[];
  permissions: Set<Permission>;
  homeLocationId: string | null;
}

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    oidc?: { state: string; nonce: string; codeVerifier: string; returnTo: string };
  }
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      principal?: Principal;
    }
  }
}

export const IS_PUBLIC = 'vf:public';
export const REQUIRED_PERMISSIONS = 'vf:permissions';

/** Route needs no session. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Route needs ALL listed permissions. Row-level scoping is still the service's job. */
export const RequirePermissions = (...permissions: Permission[]) => SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** Route needs ANY of the listed permissions (e.g. interview:read OR interview:read_own). */
export const REQUIRED_ANY_PERMISSIONS = 'vf:permissions:any';
export const RequireAnyPermission = (...permissions: Permission[]) => SetMetadata(REQUIRED_ANY_PERMISSIONS, permissions);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): Principal => {
  const req = ctx.switchToHttp().getRequest<Request>();
  if (!req.principal) throw new Error('CurrentUser used on a public route');
  return req.principal;
});
