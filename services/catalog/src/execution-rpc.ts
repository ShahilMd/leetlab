import { type Server, status } from "@grpc/grpc-js";
import { safeEqual } from "@leetlab/auth";
import type { TestcaseBundle } from "@leetlab/contracts";
import {
  type CatalogExecutionServiceServer,
  CatalogExecutionServiceService,
  problemIdSchema,
} from "@leetlab/contracts";
import { rpcError } from "./rpc-error";

export interface CatalogExecutionRepository {
  getTestcases(problemId: string, visibility: "PUBLIC" | "HIDDEN"): Promise<TestcaseBundle | null>;
}

export function registerCatalogExecution(
  server: Server,
  repository: CatalogExecutionRepository,
  secret: string,
) {
  const handlers: CatalogExecutionServiceServer = {
    async getTestcasesForExecution({ request, metadata }, done) {
      const [token] = metadata.get("x-leetlab-internal-token");
      if (typeof token !== "string" || !safeEqual(token, secret)) {
        done(rpcError(status.UNAUTHENTICATED, "Execution service authentication required"));
        return;
      }
      if (
        !problemIdSchema.safeParse(request.problemId).success ||
        (request.visibility !== "PUBLIC" && request.visibility !== "HIDDEN")
      ) {
        done(rpcError(status.INVALID_ARGUMENT, "Invalid testcase request"));
        return;
      }
      try {
        const bundle = await repository.getTestcases(request.problemId, request.visibility);
        if (!bundle) {
          done(rpcError(status.NOT_FOUND, "Published problem not found"));
          return;
        }
        done(null, bundle);
      } catch {
        done(rpcError(status.UNAVAILABLE, "Catalog testcases unavailable"));
      }
    },
  };
  server.addService(CatalogExecutionServiceService, handlers);
}
