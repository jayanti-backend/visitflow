import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { DomainError } from '@visitflow/domain';
import type { ApiError } from '@visitflow/contracts';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from './errors.js';
import { requestContext } from './request-context.js';

const DOMAIN_STATUS: Record<string, HttpStatus> = {
  INVALID_TRANSITION: HttpStatus.CONFLICT,
  SYSTEM_ACTOR_FORBIDDEN: HttpStatus.FORBIDDEN,
};

/** Maps every error to the ApiError envelope. Never leaks internals for 5xx. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('ErrorFilter');

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    const requestId = requestContext.get()?.requestId;
    const [status, body] = this.map(exception);
    if (status >= 500) this.logger.error({ err: exception, requestId }, 'Unhandled error');
    res.status(status).json({ error: { ...body, requestId } } satisfies ApiError);
  }

  private map(e: unknown): [number, ApiError['error']] {
    if (e instanceof AppError) return [e.getStatus(), { code: e.code, message: e.message, details: e.details }];
    if (e instanceof ZodError) {
      return [
        HttpStatus.UNPROCESSABLE_ENTITY,
        {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed',
          details: e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      ];
    }
    if (e instanceof DomainError) {
      return [DOMAIN_STATUS[e.code] ?? HttpStatus.UNPROCESSABLE_ENTITY, { code: e.code, message: e.message, details: e.details }];
    }
    const pg = pgError(e);
    if (pg?.code === '23505') return [HttpStatus.CONFLICT, { code: 'DUPLICATE', message: 'A record with these details already exists', details: { constraint: pg.constraint } }];
    if (pg?.code === '23P01') return [HttpStatus.CONFLICT, { code: 'SLOT_CONFLICT', message: 'Time slot conflicts with an existing booking', details: { constraint: pg.constraint } }];
    if (pg?.code === '23503') return [HttpStatus.UNPROCESSABLE_ENTITY, { code: 'INVALID_REFERENCE', message: 'Referenced record does not exist', details: { constraint: pg.constraint } }];
    if (e instanceof HttpException) {
      const status = e.getStatus();
      return [status, { code: HttpStatus[status] ?? 'HTTP_ERROR', message: e.message }];
    }
    return [HttpStatus.INTERNAL_SERVER_ERROR, { code: 'INTERNAL', message: 'Something went wrong' }];
  }
}

/** drizzle wraps driver errors; the pg error is on `.cause`. */
function pgError(e: unknown): { code: string; constraint?: string } | null {
  for (let cur: unknown = e, depth = 0; cur && depth < 3; cur = (cur as { cause?: unknown }).cause, depth++) {
    const c = cur as { code?: unknown; constraint?: string };
    if (typeof c.code === 'string' && /^[0-9A-Z]{5}$/.test(c.code)) return { code: c.code, constraint: c.constraint };
  }
  return null;
}
