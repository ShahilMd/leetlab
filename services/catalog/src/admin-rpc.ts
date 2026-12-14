import { type Metadata, type Server, type sendUnaryData, status } from "@grpc/grpc-js";
import { type AccessTokenConfig, verifyAccessToken } from "@leetlab/auth";
import {
  type CatalogAdminServiceServer,
  CatalogAdminServiceService,
  catalogDraftContentSchema,
  catalogDraftRevisionSchema,
  catalogSolutionsSchema,
  catalogTestcasesSchema,
  catalogVersionQuerySchema,
  problemIdSchema,
} from "@leetlab/contracts";
import { AppError, isAppError } from "@leetlab/errors";
import type { Logger } from "@leetlab/observability";
import { ZodError } from "zod";
import { rpcError } from "./rpc-error";
import type { CatalogAuthoring } from "./service";

const domainStatuses = {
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

export function createCatalogAdminAuthorization(jwt: AccessTokenConfig, logger: Logger) {
  return async function authorized<T>(
    metadata: Metadata,
    callback: sendUnaryData<T>,
    action: (actor: string) => Promise<T>,
  ) {
    try {
      const [header] = metadata.get("authorization");
      if (typeof header !== "string" || !header.startsWith("Bearer ")) {
        throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
      }
      const claims = await verifyAccessToken(header.slice(7), jwt).catch(() => {
        throw new AppError({ code: "UNAUTHORIZED", message: "Session expired or invalid" });
      });
      if (claims.role !== "ADMIN") {
        throw new AppError({ code: "FORBIDDEN", message: "Administrator role required" });
      }
      callback(null, await action(problemIdSchema.parse(claims.sub)));
    } catch (error) {
      if (error instanceof ZodError) {
        callback(rpcError(status.INVALID_ARGUMENT, "Invalid catalog request"));
      } else if (isAppError(error)) {
        if (error.statusCode >= 500)
          logger.warn({ code: error.code }, "catalog admin dependency failed");
        callback(rpcError(domainStatuses[error.code], error.message));
      } else {
        logger.error({ err: error }, "catalog admin operation failed");
        callback(rpcError(status.INTERNAL, "Internal server error"));
      }
    }
  };
}

export function registerAdminRpc(
  server: Server,
  authoring: CatalogAuthoring,
  jwt: AccessTokenConfig,
  logger: Logger,
): void {
  const authorized = createCatalogAdminAuthorization(jwt, logger);

  const handlers: CatalogAdminServiceServer = {
    getDraft: ({ request, metadata }, done) =>
      authorized(metadata, done, () => authoring.get(problemIdSchema.parse(request.id))),
    listVersions: ({ request, metadata }, done) =>
      authorized(metadata, done, () => {
        const query = catalogVersionQuerySchema.parse({
          cursor: request.beforeVersion || undefined,
          limit: request.limit || undefined,
        });
        return authoring.listVersions(problemIdSchema.parse(request.id), query.cursor, query.limit);
      }),
    createDraft: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.create(catalogDraftContentSchema.parse(request.content), actor),
      ),
    updateDraft: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.update(
          catalogDraftRevisionSchema.parse(request.draft),
          catalogDraftContentSchema.parse(request.content),
          actor,
        ),
      ),
    setTestcases: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.setTestcases(
          catalogDraftRevisionSchema.parse(request.draft),
          catalogTestcasesSchema.parse(request.testcases),
          actor,
        ),
      ),
    setReferenceSolutions: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.setSolutions(
          catalogDraftRevisionSchema.parse(request.draft),
          catalogSolutionsSchema.parse(request.solutions),
          actor,
        ),
      ),
    publish: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.publish(catalogDraftRevisionSchema.parse(request), actor),
      ),
    delete: ({ request, metadata }, done) =>
      authorized(metadata, done, (actor) =>
        authoring.delete(catalogDraftRevisionSchema.parse(request), actor),
      ),
  };
  server.addService(CatalogAdminServiceService, handlers);
}
