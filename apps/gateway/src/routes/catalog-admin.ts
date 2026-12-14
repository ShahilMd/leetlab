import { cookieNames } from "@leetlab/auth";
import {
  catalogAdminDraftSchema,
  catalogDraftContentSchema,
  catalogExpectedRevisionSchema,
  catalogPublishedRevisionSchema,
  catalogSolutionsSchema,
  catalogTestcasesSchema,
  catalogVersionQuerySchema,
  catalogVersionSummarySchema,
  problemIdSchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import type { CatalogAdminClient } from "../catalog-admin-client";
import { success } from "../helpers";
import { errorEnvelopeSchema, errorResponses, metaSchema, successEnvelope } from "../schemas";

export const catalogAdminRoutes: FastifyPluginAsyncZod<{
  catalog: CatalogAdminClient;
  cookieSecure: boolean;
}> = async (app, { catalog, cookieSecure }) => {
  const accessCookie = cookieNames(cookieSecure).access;
  const preHandler = [app.authenticate, app.requireAdmin];
  const params = z.object({ id: problemIdSchema });
  const revision = z.object({ expectedRevision: catalogExpectedRevisionSchema });
  const errors = {
    ...errorResponses,
    404: errorEnvelopeSchema,
    503: errorEnvelopeSchema,
    504: errorEnvelopeSchema,
  };
  const common = { tags: ["admin"], security: [{ cookieAuth: [] }] };
  const draftResponse = successEnvelope(catalogAdminDraftSchema);
  const publishedResponse = successEnvelope(catalogPublishedRevisionSchema);

  function token(request: FastifyRequest): string {
    const value = request.cookies[accessCookie];
    if (!value) throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
    return value;
  }

  app.post(
    "/",
    {
      prefixTrailingSlash: "no-slash",
      preHandler,
      schema: {
        ...common,
        body: catalogDraftContentSchema,
        response: { ...errors, 201: draftResponse },
      },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          success(
            catalogAdminDraftSchema.parse(await catalog.create(request.body, token(request))),
            request.id,
          ),
        ),
  );

  app.get(
    "/:id",
    {
      preHandler,
      schema: { ...common, params, response: { ...errors, 200: draftResponse } },
    },
    async (request) =>
      success(
        catalogAdminDraftSchema.parse(await catalog.get(request.params.id, token(request))),
        request.id,
      ),
  );

  app.get(
    "/:id/versions",
    {
      preHandler,
      schema: {
        ...common,
        params,
        querystring: catalogVersionQuerySchema,
        response: {
          ...errors,
          200: z.object({
            data: z.array(catalogVersionSummarySchema),
            meta: metaSchema.extend({ cursor: z.number().int().positive().nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const { cursor, limit } = request.query;
      const result = await catalog.listVersions(
        {
          id: request.params.id,
          beforeVersion: cursor ?? 0,
          limit,
        },
        token(request),
      );
      return {
        data: result.versions.map((row) => ({
          ...row,
          publishedBy: row.publishedBy || null,
          publishedAt: row.publishedAt || null,
        })),
        meta: { requestId: request.id, cursor: result.nextCursor || null },
      };
    },
  );

  app.put(
    "/:id",
    {
      preHandler,
      schema: {
        ...common,
        params,
        body: revision.extend({ content: catalogDraftContentSchema }),
        response: { ...errors, 200: draftResponse },
      },
    },
    async (request) => {
      const { expectedRevision, content } = request.body;
      const draft = await catalog.update(
        { id: request.params.id, expectedRevision },
        content,
        token(request),
      );
      return success(catalogAdminDraftSchema.parse(draft), request.id);
    },
  );

  app.post(
    "/:id/testcases",
    {
      preHandler,
      schema: {
        ...common,
        params,
        body: revision.extend({ testcases: catalogTestcasesSchema }),
        response: { ...errors, 200: draftResponse },
      },
    },
    async (request) => {
      const { expectedRevision, testcases } = request.body;
      const draft = await catalog.setTestcases(
        { id: request.params.id, expectedRevision },
        testcases,
        token(request),
      );
      return success(catalogAdminDraftSchema.parse(draft), request.id);
    },
  );

  app.put(
    "/:id/reference-solutions",
    {
      preHandler,
      schema: {
        ...common,
        params,
        body: revision.extend({ solutions: catalogSolutionsSchema }),
        response: { ...errors, 200: draftResponse },
      },
    },
    async (request) => {
      const { expectedRevision, solutions } = request.body;
      const draft = await catalog.setSolutions(
        { id: request.params.id, expectedRevision },
        solutions,
        token(request),
      );
      return success(catalogAdminDraftSchema.parse(draft), request.id);
    },
  );

  app.post(
    "/:id/publish",
    {
      preHandler,
      schema: {
        ...common,
        params,
        body: revision,
        response: { ...errors, 200: publishedResponse },
      },
    },
    async (request) =>
      success(
        await catalog.publish(
          {
            id: request.params.id,
            expectedRevision: request.body.expectedRevision,
          },
          token(request),
        ),
        request.id,
      ),
  );

  app.delete(
    "/:id",
    {
      preHandler,
      schema: {
        ...common,
        params,
        body: revision,
        response: { ...errors, 200: publishedResponse },
      },
    },
    async (request) =>
      success(
        await catalog.delete(
          {
            id: request.params.id,
            expectedRevision: request.body.expectedRevision,
          },
          token(request),
        ),
        request.id,
      ),
  );
};
