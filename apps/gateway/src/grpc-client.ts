import {
  type CallOptions,
  type ClientUnaryCall,
  Metadata,
  type ServiceError,
  status,
} from "@grpc/grpc-js";
import { AppError, type ErrorCode } from "@leetlab/errors";

const GRPC_TO_CODE: Record<number, ErrorCode> = {
  [status.INVALID_ARGUMENT]: "INVALID_ARGUMENT",
  [status.NOT_FOUND]: "NOT_FOUND",
  [status.UNAUTHENTICATED]: "UNAUTHORIZED",
  [status.PERMISSION_DENIED]: "FORBIDDEN",
  [status.ALREADY_EXISTS]: "CONFLICT",
  [status.RESOURCE_EXHAUSTED]: "RESOURCE_EXHAUSTED",
  [status.DEADLINE_EXCEEDED]: "DEADLINE_EXCEEDED",
  [status.UNAVAILABLE]: "UNAVAILABLE",
  [status.INTERNAL]: "INTERNAL",
};

type UnaryMethod<TRequest, TResponse> = (
  request: TRequest,
  metadata: Metadata,
  options: Partial<CallOptions>,
  callback: (error: ServiceError | null, response: TResponse) => void,
) => ClientUnaryCall;

function mapGrpcError(error: ServiceError): AppError {
  const code = GRPC_TO_CODE[error.code] ?? "INTERNAL";
  const message =
    code === "INTERNAL"
      ? "Internal server error"
      : error.details || error.message || "Request failed";
  return new AppError({ code, message, cause: error });
}

export function invoke<TRequest, TResponse>(
  method: UnaryMethod<TRequest, TResponse>,
  request: TRequest,
  timeoutMs = 5_000,
  metadata = new Metadata(),
): Promise<TResponse> {
  return new Promise((resolve, reject) => {
    const call = method(
      request,
      metadata,
      { deadline: Date.now() + timeoutMs },
      (error, response) => {
        if (error) {
          reject(mapGrpcError(error));
          return;
        }
        resolve(response);
      },
    );
    call.on("status", () => undefined);
  });
}
