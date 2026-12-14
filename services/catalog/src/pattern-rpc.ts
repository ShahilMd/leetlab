import { type Server, type sendUnaryData, status } from "@grpc/grpc-js";
import type { AccessTokenConfig } from "@leetlab/auth";
import {
  catalogDraftRevisionSchema,
  type PatternAuthoringServiceServer,
  PatternAuthoringServiceService,
  type PatternServiceServer,
  PatternServiceService,
  patternAuthoringSchema,
  patternCreateSchema,
  patternListSchema,
  patternProblemListSchema,
  patternSlugSchema,
  problemIdSchema,
} from "@leetlab/contracts";
import { isAppError } from "@leetlab/errors";
import type { Logger } from "@leetlab/observability";
import { ZodError } from "zod";
import { createCatalogAdminAuthorization } from "./admin-rpc";
import type { createCatalogReadCache } from "./cache";
import type { createPatternRepository } from "./repository/patterns";
import { rpcError } from "./rpc-error";

export function registerPatternRpc(
  server: Server,
  repository: ReturnType<typeof createPatternRepository>,
  cache: ReturnType<typeof createCatalogReadCache>,
  jwt: AccessTokenConfig,
  logger: Logger,
) {
  async function read<T>(done: sendUnaryData<T>, action: () => Promise<T>) {
    try {
      done(null, await action());
    } catch (error) {
      if (isAppError(error) && error.code === "NOT_FOUND") {
        done(rpcError(status.NOT_FOUND, error.message));
      } else if (
        error instanceof ZodError ||
        (isAppError(error) && error.code === "INVALID_ARGUMENT")
      ) {
        done(
          rpcError(
            status.INVALID_ARGUMENT,
            error instanceof ZodError ? "Invalid pattern request" : error.message,
          ),
        );
      } else {
        logger.error({ err: error }, "pattern read failed");
        done(rpcError(status.INTERNAL, "Internal server error"));
      }
    }
  }
  const patterns: PatternServiceServer = {
    listPatterns: ({ request }, done) =>
      read(done, () => {
        const query = patternListSchema.parse({
          category: request.category || undefined,
          difficulty: request.difficulty || undefined,
          sort: request.sort || undefined,
          cursor: request.cursor || undefined,
          limit: request.limit || undefined,
        });
        return cache("patterns", query, () => repository.list(query));
      }),
    getPattern: ({ request }, done) =>
      read(done, () => {
        const slug = patternSlugSchema.parse(request.slug);
        return cache("pattern", slug, () => repository.detail(slug));
      }),
    listLinkedProblems: ({ request }, done) =>
      read(done, () => {
        const slug = patternSlugSchema.parse(request.slug);
        const query = patternProblemListSchema.parse({
          difficulty: request.difficulty || undefined,
          cursor: request.cursor || undefined,
          limit: request.limit || undefined,
        });
        return cache("pattern-problems", { slug, query }, () => repository.linked(slug, query));
      }),
  };
  const authorize = createCatalogAdminAuthorization(jwt, logger);
  const authoring: PatternAuthoringServiceServer = {
    createPattern: ({ request, metadata }, done) =>
      authorize(metadata, done, () => {
        const { slug, ...input } = patternCreateSchema.parse(request);
        return repository.create(slug, input);
      }),
    previewPattern: ({ request, metadata }, done) =>
      authorize(metadata, done, () => repository.preview(problemIdSchema.parse(request.id))),
    updatePattern: ({ request, metadata }, done) =>
      authorize(metadata, done, () => {
        const { id, expectedRevision } = catalogDraftRevisionSchema.parse(request.draft);
        return repository.update(id, expectedRevision, patternAuthoringSchema.parse(request));
      }),
    publishPattern: ({ request, metadata }, done) =>
      authorize(metadata, done, (actor) => {
        const { id, expectedRevision } = catalogDraftRevisionSchema.parse(request);
        return repository.publish(id, expectedRevision, actor);
      }),
  };
  server.addService(PatternServiceService, patterns);
  server.addService(PatternAuthoringServiceService, authoring);
}
