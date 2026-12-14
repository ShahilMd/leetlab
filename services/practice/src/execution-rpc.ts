import type { Metadata, Server, sendUnaryData } from "@grpc/grpc-js";
import { safeEqual } from "@leetlab/auth";
import {
  type ExecutionJobServiceServer,
  ExecutionJobServiceService,
  executionCompleteSchema,
  problemIdSchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import { z } from "zod";
import { toServiceError } from "./grpc-errors";
import type { ExecutionRepository } from "./repository/execution";

export function registerExecutionJobs(
  server: Server,
  repository: ExecutionRepository,
  secret: string,
) {
  async function authorized<T>(
    metadata: Metadata,
    done: sendUnaryData<T>,
    action: () => Promise<T>,
  ) {
    try {
      const [token] = metadata.get("x-leetlab-internal-token");
      if (typeof token !== "string" || !safeEqual(token, secret)) {
        throw new AppError({
          code: "UNAUTHORIZED",
          message: "Execution service authentication required",
        });
      }
      done(null, await action());
    } catch (error) {
      done(
        toServiceError(
          error instanceof z.ZodError
            ? new AppError({ code: "INVALID_ARGUMENT", message: "Invalid execution request" })
            : error,
        ),
      );
    }
  }
  const handlers: ExecutionJobServiceServer = {
    claim: ({ request, metadata }, done) =>
      authorized(metadata, done, () =>
        repository.claim(
          problemIdSchema.parse(request.id),
          z.number().int().positive().max(2_147_483_647).parse(request.delivery),
        ),
      ),
    complete: ({ request, metadata }, done) =>
      authorized(metadata, done, () => repository.complete(executionCompleteSchema.parse(request))),
  };
  server.addService(ExecutionJobServiceService, handlers);
}
