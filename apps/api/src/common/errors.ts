import { HttpException, HttpStatus } from '@nestjs/common';

/** Application error with a stable machine-readable code; rendered as ApiError by the filter. */
export class AppError extends HttpException {
  constructor(
    status: HttpStatus,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }
}

export const NotFound = (entity: string) => new AppError(HttpStatus.NOT_FOUND, 'NOT_FOUND', `${entity} not found`);

export const StaleVersion = () =>
  new AppError(HttpStatus.CONFLICT, 'STALE_VERSION', 'This record was changed by someone else. Reload and try again.');

export const Conflict = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.CONFLICT, code, message, details);

export const Unprocessable = (code: string, message: string, details?: unknown) =>
  new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
