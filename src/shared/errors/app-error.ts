// `field` is the path of what failed, like "tags.0.slug". If it is not a field, it says "body" or
// "url".
export interface ErrorDetail {
  field: string;
  message: string;
}

// An error that the client can do something about. Any other one is a failure of the API.
export class AppError extends Error {
  constructor(
    message: string,
    readonly statusCode: number,
    // The SDK and the dashboard decide what to do by the code, so it never changes. The message can.
    readonly code: string,
    readonly details?: ErrorDetail[],
  ) {
    super(message);
  }
}

export class ValidationError extends AppError {
  constructor(details: ErrorDetail[]) {
    super("Datos inválidos", 400, "VALIDATION_ERROR", details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message: string) {
    super(message, 401, "UNAUTHORIZED");
  }
}

export class NotFoundError extends AppError {
  constructor(message = "Recurso no encontrado") {
    super(message, 404, "NOT_FOUND");
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, 409, "CONFLICT");
  }
}
