export type DomainErrorCode =
  | 'INVALID_TRANSITION'
  | 'SYSTEM_ACTOR_FORBIDDEN'
  | 'REASON_REQUIRED'
  | 'EXIT_TIME_REQUIRED'
  | 'INVALID_TIME';

/** Business-rule violation. The API maps it to HTTP 409/422. */
export class DomainError extends Error {
  constructor(
    public readonly code: DomainErrorCode,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainError';
  }
}
