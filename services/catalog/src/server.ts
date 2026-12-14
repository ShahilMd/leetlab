import { Server, status } from "@grpc/grpc-js";
import {
  type CatalogServiceServer,
  CatalogServiceService,
  type HealthServiceServer,
  HealthServiceService,
  problemIdSchema,
  problemListQuerySchema,
} from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import type { CatalogRepository } from "./repository";

import { rpcError } from "./rpc-error";

export function createCatalogServer(repository: CatalogRepository, logger: Logger): Server {
  const server = new Server();
  const handlers: CatalogServiceServer = {
    async listProblems({ request }, callback) {
      const query = problemListQuerySchema.safeParse({
        difficulty: request.difficulty || undefined,
        tag: request.tag || undefined,
        pattern: request.pattern || undefined,
        source: request.source || undefined,
        q: request.q || undefined,
        cursor: request.cursor || undefined,
        limit: request.limit || undefined,
      });
      if (!query.success) {
        callback(rpcError(status.INVALID_ARGUMENT, "Invalid problem list filters"));
        return;
      }
      try {
        callback(null, await repository.list(query.data));
      } catch (error) {
        logger.error({ err: error }, "catalog list failed");
        callback(rpcError(status.INTERNAL, "Internal server error"));
      }
    },

    async getProblemPublic({ request }, callback) {
      if (!problemIdSchema.safeParse(request.id).success) {
        callback(rpcError(status.INVALID_ARGUMENT, "Invalid problem ID"));
        return;
      }
      try {
        const problem = await repository.getPublic(request.id);
        if (!problem) {
          callback(rpcError(status.NOT_FOUND, "Problem not found"));
          return;
        }
        callback(null, problem);
      } catch (error) {
        logger.error({ err: error }, "catalog detail failed");
        callback(rpcError(status.INTERNAL, "Internal server error"));
      }
    },
  };

  server.addService(CatalogServiceService, handlers);
  const health: HealthServiceServer = {
    ping(call, callback) {
      callback(null, {
        message: `pong:${call.request.message}`,
        service: "catalog",
        timestamp: new Date().toISOString(),
      });
    },
  };
  server.addService(HealthServiceService, health);
  return server;
}
