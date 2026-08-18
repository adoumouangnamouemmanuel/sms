export type AccessErrorCode = 'FORBIDDEN' | 'ACCESS_FAILED';

/** Public-safe access error with a stable API code. */
export class AccessServiceError extends Error {
  constructor(
    readonly code: AccessErrorCode,
    readonly statusCode: number,
    readonly publicMessage: string
  ) {
    super(publicMessage);
    this.name = 'AccessServiceError';
  }
}

export function accessForbidden() {
  return new AccessServiceError(
    'FORBIDDEN',
    403,
    "Vous n'avez pas l'autorisation d'effectuer cette action."
  );
}
