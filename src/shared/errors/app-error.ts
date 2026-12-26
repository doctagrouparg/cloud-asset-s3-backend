// `field` is the path of what failed, like "tags.0.slug". If it is not a field, it says "body" or
// "url".
export interface ErrorDetail {
  field: string;
  message: string;
}

// The status of each code. The contract also takes it from here.
export const statusOf = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  INVALID_CODE: 401,
  FORBIDDEN: 403,
  MFA_SETUP_REQUIRED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  EDIT_CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
} as const;

export type ErrorCode = keyof typeof statusOf;

// An error that the client can do something about. Any other one is a failure of the API.
export class AppError extends Error {
  constructor(
    message: string,
    // The SDK and the dashboard decide what to do by the code, so it never changes. The message can.
    readonly code: ErrorCode,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
  }

  get statusCode() {
    return statusOf[this.code];
  }
}

export class ValidationError extends AppError {
  constructor(details: ErrorDetail[]) {
    super("Datos inválidos", "VALIDATION_ERROR", details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string) {
    super(message, "UNAUTHORIZED");
  }
}

// Not the one before, which says that there is no session: here only the code is missing.
export class InvalidCodeError extends AppError {
  constructor() {
    super("El código no es correcto, o ya se usó", "INVALID_CODE");
  }
}

export class ForbiddenError extends AppError {
  constructor(message: string) {
    super(message, "FORBIDDEN");
  }
}

// The permission is not what is missing, and turning it on is something that the person can do.
export class MfaSetupRequiredError extends AppError {
  constructor() {
    super("Tu rol necesita el segundo factor: primero hay que activarlo", "MFA_SETUP_REQUIRED");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Recurso no encontrado") {
    super(message, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, "CONFLICT");
  }
}

// Not the one before, which another value solves: here somebody else changed it first, and whoever
// asks has to see how it is now.
export class EditConflictError extends AppError {
  constructor() {
    super("Alguien lo cambió antes. Hay que volver a cargarlo", "EDIT_CONFLICT");
  }
}

export class RateLimitedError extends AppError {
  // How many seconds to wait.
  constructor(readonly retryAfter: number) {
    super("Demasiados intentos. Hay que esperar unos minutos", "RATE_LIMITED");
  }
}
