import { cookieNames } from "@leetlab/auth";
import {
  catalogExpectedRevisionSchema,
  patternAuthoringSchema,
  patternCreateSchema,
  patternDetailSchema,
  patternDraftSchema,
  patternLearningStateSchema,
  patternListSchema,
  patternProblemListSchema,
  patternSlugSchema,
  patternSummarySchema,
  problemIdSchema,
  problemSummarySchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { success } from "../helpers";
import type { PatternClient } from "../pattern-client";
import type { PracticeClient } from "../practice-client";
import { errorEnvelopeSchema, errorResponses, metaSchema, successEnvelope } from "../schemas";

export const patternRoutes: FastifyPluginAsyncZod<{
  patterns: PatternClient;
  cookieSecure: boolean;
  practice?: PracticeClient;
}> = async (app, { patterns, cookieSecure, practice }) => {
  const errors = {
    ...errorResponses,
    404: errorEnvelopeSchema,
    503: errorEnvelopeSchema,
    504: errorEnvelopeSchema,
  };
  const tags = ["Patterns"];
  const slugParams = z.object({ slug: patternSlugSchema });
  const idParams = z.object({ id: problemIdSchema });
  const revision = z.object({ expectedRevision: catalogExpectedRevisionSchema });
  const draft = successEnvelope(patternDraftSchema);
  const admin = { tags: ["admin"], security: [{ cookieAuth: [] }] };
  const preHandler = [app.authenticate, app.requireAdmin];
  const accessCookie = cookieNames(cookieSecure).access;
  function token(request: FastifyRequest) {
    const value = request.cookies[accessCookie];
    if (!value) throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
    return value;
  }

  app.get(
    "/patterns",
    {
      schema: {
        tags,
        querystring: patternListSchema,
        response: {
          ...errors,
          200: z.object({
            data: z.array(patternSummarySchema),
            meta: metaSchema.extend({ cursor: patternSlugSchema.nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const { category, difficulty, sort, cursor, limit } = request.query;
      const result = await patterns.list({
        category: category ?? "",
        difficulty: difficulty ?? "",
        sort,
        cursor: cursor ?? "",
        limit,
      });
      return {
        data: result.patterns.map((row) => patternSummarySchema.parse(row)),
        meta: { requestId: request.id, cursor: result.nextCursor || null },
      };
    },
  );

  app.get(
    "/patterns/:slug",
    {
      schema: {
        tags,
        params: slugParams,
        response: { ...errors, 200: successEnvelope(patternDetailSchema) },
      },
    },
    async (request) =>
      success(patternDetailSchema.parse(await patterns.detail(request.params.slug)), request.id),
  );

  app.get(
    "/patterns/:slug/problems",
    {
      schema: {
        tags,
        params: slugParams,
        querystring: patternProblemListSchema,
        response: {
          ...errors,
          200: z.object({
            data: z.array(problemSummarySchema),
            meta: metaSchema.extend({ cursor: problemIdSchema.nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const { difficulty, cursor, limit } = request.query;
      const result = await patterns.linked({
        slug: request.params.slug,
        difficulty: difficulty ?? "",
        cursor: cursor ?? "",
        limit,
      });
      return {
        data: result.problems.map((row) => problemSummarySchema.parse(row)),
        meta: { requestId: request.id, cursor: result.nextCursor || null },
      };
    },
  );

  if (practice) {
    const schema = {
      tags,
      params: slugParams,
      security: [{ cookieAuth: [] }],
      response: { ...errors, 200: successEnvelope(patternLearningStateSchema) },
    };
    app.post("/patterns/:slug/view", { preHandler: app.authenticate, schema }, async (request) => {
      const pattern = patternDetailSchema.parse(await patterns.detail(request.params.slug));
      return success(
        patternLearningStateSchema.parse(
          await practice.recordPatternView(pattern.summary.id, token(request)),
        ),
        request.id,
      );
    });
    app.get(
      "/patterns/:slug/progress",
      { preHandler: app.authenticate, schema },
      async (request) => {
        const pattern = patternDetailSchema.parse(await patterns.detail(request.params.slug));
        return success(
          patternLearningStateSchema.parse(
            await practice.getPatternLearning(pattern.summary.id, token(request)),
          ),
          request.id,
        );
      },
    );
  }

  app.post(
    "/admin/patterns",
    {
      preHandler,
      schema: { ...admin, body: patternCreateSchema, response: { ...errors, 201: draft } },
    },
    async (request, reply) =>
      reply
        .code(201)
        .send(
          success(
            patternDraftSchema.parse(await patterns.create(request.body, token(request))),
            request.id,
          ),
        ),
  );
  app.get(
    "/admin/patterns/:id/preview",
    {
      preHandler,
      schema: { ...admin, params: idParams, response: { ...errors, 200: draft } },
    },
    async (request) =>
      success(
        patternDraftSchema.parse(await patterns.preview(request.params.id, token(request))),
        request.id,
      ),
  );
  app.put(
    "/admin/patterns/:id",
    {
      preHandler,
      schema: {
        ...admin,
        params: idParams,
        body: patternAuthoringSchema.extend(revision.shape),
        response: { ...errors, 200: draft },
      },
    },
    async (request) => {
      const { expectedRevision, ...input } = request.body;
      return success(
        patternDraftSchema.parse(
          await patterns.update(
            {
              ...input,
              draft: { id: request.params.id, expectedRevision },
            },
            token(request),
          ),
        ),
        request.id,
      );
    },
  );
  app.post(
    "/admin/patterns/:id/publish",
    {
      preHandler,
      schema: { ...admin, params: idParams, body: revision, response: { ...errors, 200: draft } },
    },
    async (request) =>
      success(
        patternDraftSchema.parse(
          await patterns.publish(
            {
              id: request.params.id,
              expectedRevision: request.body.expectedRevision,
            },
            token(request),
          ),
        ),
        request.id,
      ),
  );
};
