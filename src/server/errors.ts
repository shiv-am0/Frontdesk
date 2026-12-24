/**
 * Errors the service layer throws on purpose. Route handlers turn them into
 * HTTP responses; anything else becomes a generic 500.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export class NotFoundError extends AppError {
  constructor(what: string) {
    super(404, "not_found", `${what} not found`);
  }
}

export class ValidationError extends AppError {
  constructor(message: string) {
    super(400, "invalid_request", message);
  }
}

/** The request is valid but the current state doesn't allow it (e.g. nudging someone who opted out). */
export class ConflictError extends AppError {
  constructor(message: string) {
    super(409, "conflict", message);
  }
}
