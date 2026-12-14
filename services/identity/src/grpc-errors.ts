import { Metadata, type ServiceError, status } from "@grpc/grpc-js";
import { AppError, type ErrorCode, isAppError } from "@leetlab/errors";

const CODE_TO_GRPC: Record<ErrorCode, status> = {
  INVALID_ARGUMENT: status.INVALID_ARGUMENT,
  NOT_FOUND: status.NOT_FOUND,
  UNAUTHORIZED: status.UNAUTHENTICATED,
  FORBIDDEN: status.PERMISSION_DENIED,
  CONFLICT: status.ALREADY_EXISTS,
  RESOURCE_EXHAUSTED: status.RESOURCE_EXHAUSTED,
  DEADLINE_EXCEEDED: status.DEADLINE_EXCEEDED,
  UNAVAILABLE: status.UNAVAILABLE,
  INTERNAL: status.INTERNAL,
};

/**
 * Converts domain errors to a gRPC status without leaking internal details.
 * The gateway maps the status back to the public error envelope.
 */
export function toServiceError(error: unknown): ServiceError {
  const metadata = new Metadata();

  if (isAppError(error)) {
    metadata.set("x-leetlab-error-code", error.code);
    return Object.assign(new Error(error.message), {
      code: CODE_TO_GRPC[error.code],
      details: error.message,
      metadata,
    });
  }

  return Object.assign(new Error("Internal server error"), {
    code: status.INTERNAL,
    details: "Internal server error",
    metadata,
  });
}

export function asAppError(error: unknown): AppError {
  if (isAppError(error)) return error;
  return new AppError({ code: "INTERNAL", message: "Internal server error", cause: error });
}
