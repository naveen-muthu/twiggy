/**
 * Base application error carrying HTTP status code and machine-readable error code.
 */
export class AppError extends Error {
  constructor(status, code, message, details = undefined) {
    super(message);
    this.name = this.constructor.name;
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message, code = 'VALIDATION_ERROR', details = undefined) {
    super(400, code, message, details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required.', code = 'UNAUTHORIZED') {
    super(401, code, message);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Access denied.', code = 'FORBIDDEN') {
    super(403, code, message);
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Resource not found.', code = 'NOT_FOUND') {
    super(404, code, message);
  }
}

export class ConflictError extends AppError {
  constructor(message, code = 'CONFLICT', details = undefined) {
    super(409, code, message, details);
  }
}

export class SafetyError extends AppError {
  constructor(message, code = 'SAFETY_VIOLATION', details = undefined) {
    super(422, code, message, details);
  }
}
