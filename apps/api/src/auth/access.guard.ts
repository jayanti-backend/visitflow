import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Permission } from '@visitflow/domain';
import type { Request } from 'express';
import { AppError } from '../common/errors.js';
import { requestContext } from '../common/request-context.js';
import { IS_PUBLIC, REQUIRED_ANY_PERMISSIONS, REQUIRED_PERMISSIONS } from './principal.js';
import { PrincipalService } from './principal.service.js';

/**
 * Global guard. Deny by default:
 * - every route needs a valid session unless marked @Public()
 * - the user is re-loaded each request; disabled users are logged out at once
 * - @RequirePermissions / @RequireAnyPermission are checked against the user's roles
 */
@Injectable()
export class AccessGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly principals: PrincipalService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest<Request>();
    const userId = req.session?.userId;
    if (!userId) throw new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'Please sign in');

    const principal = await this.principals.load(userId);
    if (!principal) {
      await new Promise<void>((resolve) => req.session.destroy(() => resolve()));
      throw new AppError(HttpStatus.UNAUTHORIZED, 'UNAUTHENTICATED', 'Your account is not active');
    }
    req.principal = principal;
    requestContext.setUser(principal.id);

    const all = this.reflector.getAllAndOverride<Permission[] | undefined>(REQUIRED_PERMISSIONS, targets) ?? [];
    const any = this.reflector.getAllAndOverride<Permission[] | undefined>(REQUIRED_ANY_PERMISSIONS, targets) ?? [];
    const okAll = all.every((p) => principal.permissions.has(p));
    const okAny = any.length === 0 || any.some((p) => principal.permissions.has(p));
    if (!okAll || !okAny) {
      throw new AppError(HttpStatus.FORBIDDEN, 'FORBIDDEN', 'You do not have permission to do this');
    }
    return true;
  }
}
