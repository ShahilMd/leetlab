import { Server, ServerCredentials, status } from "@grpc/grpc-js";
import type { AccessTokenConfig } from "@leetlab/auth";
import {
  type CatalogServiceServer,
  CatalogServiceService,
  type HealthServiceServer,
  HealthServiceService,
  problemIdSchema,
  problemListQuerySchema,
} from "@leetlab/contracts";
import { isAppError } from "@leetlab/errors";
import type { Logger } from "@leetlab/observability";
import { registerAdminRpc } from "./admin-rpc";
import { rpcError } from "./rpc-error";
import type { CatalogService } from "./service";

interface CatalogServerOptions {
  service: CatalogService;
  jwt: AccessTokenConfig;
  logger: Logger;
  checkReady: () => Promise<unknown>;
}

export function createCatalogServer({
  service,
  jwt,
  logger,
  checkReady,
}: CatalogServerOptions): Server {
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
        callback(null, await service.listProblems(query.data));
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
        callback(null, await service.getProblemPublic(request.id));
      } catch (error) {
        if (isAppError(error) && error.code === "NOT_FOUND") {
          callback(rpcError(status.NOT_FOUND, error.message));
          return;
        }
        logger.error({ err: error }, "catalog detail failed");
        callback(rpcError(status.INTERNAL, "Internal server error"));
      }
    },
  };
  const health: HealthServiceServer = {
    async ping({ request }, callback) {
      try {
        await checkReady();
        callback(null, {
          message: `pong:${request.message}`,
          service: "catalog",
          timestamp: new Date().toISOString(),
        });
      } catch {
        callback(rpcError(status.UNAVAILABLE, "Catalog database is not ready"));
      }
    },
  };

  server.addService(CatalogServiceService, handlers);
  server.addService(HealthServiceService, health);
  registerAdminRpc(server, service.authoring, jwt, logger);
  return server;
}

export function bindServer(server: Server, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => {
      if (error) reject(error);
      else resolve(port);
    });
  });
}
