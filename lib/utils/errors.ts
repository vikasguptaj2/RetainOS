export type AppErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_ERROR"
  | "CONFLICT"
  | "STATE_TRANSITION_INVALID"
  | "INSUFFICIENT_INVENTORY"
  | "RATE_LIMITED"
  | "UPLOAD_INVALID"
  | "INTERNAL_ERROR";

const STATUS_MAP: Record<AppErrorCode, number> = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_ERROR: 422,
  CONFLICT: 409,
  STATE_TRANSITION_INVALID: 409,
  INSUFFICIENT_INVENTORY: 409,
  RATE_LIMITED: 429,
  UPLOAD_INVALID: 400,
  INTERNAL_ERROR: 500,
};

/** Domain error with safe user-facing messages and HTTP status codes. */
export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: AppErrorCode,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = STATUS_MAP[code];
    this.details = details;
  }
}

export function toPublicErrorResponse(error: unknown): {
  status: number;
  body: { error: { code: AppErrorCode; message: string; details?: Record<string, unknown> } };
} {
  if (error instanceof AppError) {
    return {
      status: error.statusCode,
      body: {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details ? { details: error.details } : {}),
        },
      },
    };
  }

  console.error("[RetainOS] Unhandled server error:", error);
  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred while processing the request.",
      },
    },
  };
}
