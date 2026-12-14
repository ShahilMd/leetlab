import { Server, ServerCredentials, status } from "@grpc/grpc-js";
import { safeEqual } from "@leetlab/auth";
import {
  type ReferenceValidationServiceServer,
  ReferenceValidationServiceService,
} from "@leetlab/contracts";
import { isAppError } from "@leetlab/errors";
import type { Logger } from "@leetlab/observability";
import { type ExecutionService, validationRequest } from "./service";

export function createExecutionServer(service: ExecutionService, secret: string, logger: Logger) {
  const server = new Server();
  const validation: ReferenceValidationServiceServer = {
    async validateReferenceSolutions(call, done) {
      const [token] = call.metadata.get("x-leetlab-execution-token");
      if (typeof token !== "string" || !safeEqual(token, secret)) {
        done({
          code: status.UNAUTHENTICATED,
          message: "Execution service authentication required",
        });
        return;
      }
      const parsed = validationRequest.safeParse(call.request);
      if (!parsed.success) {
        done({ code: status.INVALID_ARGUMENT, message: "Invalid reference validation request" });
        return;
      }
      const cancelled = new AbortController();
      const timeout = AbortSignal.timeout(18_000);
      const onCancel = () => cancelled.abort();
      call.once("cancelled", onCancel);
      if (call.cancelled) onCancel();
      try {
        done(
          null,
          await service.validateReferenceSolutions(
            parsed.data,
            AbortSignal.any([cancelled.signal, timeout]),
          ),
        );
      } catch (error) {
        if (call.cancelled) return;
        if (timeout.aborted) {
          done({ code: status.DEADLINE_EXCEEDED, message: "Reference validation timed out" });
        } else if (isAppError(error)) {
          const code =
            error.code === "RESOURCE_EXHAUSTED" ? status.RESOURCE_EXHAUSTED : status.UNAVAILABLE;
          done({ code, message: error.message });
        } else {
          logger.error({ err: error }, "reference validation failed");
          done({ code: status.INTERNAL, message: "Reference validation failed" });
        }
      } finally {
        call.removeListener("cancelled", onCancel);
      }
    },
  };
  server.addService(ReferenceValidationServiceService, validation);
  return server;
}

export function bindServer(server: Server, address: string): Promise<number> {
  return new Promise((resolve, reject) =>
    server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => {
      if (error) reject(error);
      else resolve(port);
    }),
  );
}
