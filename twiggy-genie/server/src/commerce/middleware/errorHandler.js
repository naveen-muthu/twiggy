import { AppError } from '../../utils/errors.js';

/**
 * Centralized Express error handler mapping AppErrors and database constraint
 * errors into clean JSON responses without leaking internal secrets.
 */
export function errorHandler(err, _req, res, _next) {
  if (err instanceof AppError) {
    const body = {
      error: {
        code: err.code,
        message: err.message,
      },
    };
    if (err.details !== undefined) {
      body.error.details = err.details;
    }
    return res.status(err.status).json(body);
  }

  if (err?.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({
      error: {
        code: 'DUPLICATE_RESOURCE',
        message: 'A record with those unique details already exists.',
      },
    });
  }

  if (err?.code === 'ER_NO_REFERENCED_ROW_2' || err?.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(400).json({
      error: {
        code: 'INTEGRITY_CONSTRAINT',
        message: 'Referenced record does not exist or cannot be modified.',
      },
    });
  }

  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({
      error: {
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
      },
    });
  }

  console.error('[UnhandledError]', err?.message || err);
  return res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred.',
    },
  });
}
