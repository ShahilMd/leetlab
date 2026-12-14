import {
  problemIdSchema,
  problemListQuerySchema,
  problemSummarySchema,
  publicProblemSchema,
} from "@leetlab/contracts";
import type { FastifyPluginAsync } from "fastify";
import type { ZodTypeProvider } from "fastify-type-provider-zod";
import { z } from "zod";
import type { CatalogClient } from "../catalog-client";
import { success } from "../helpers";
import { errorEnvelopeSchema, metaSchema, successEnvelope } from "../schemas";

export const problemRoutes: FastifyPluginAsync<{ catalog: CatalogClient }> = async (
  app,
  { catalog },
) => {
  const router = app.withTypeProvider<ZodTypeProvider>();
  const errors = {
    400: errorEnvelopeSchema,
    404: errorEnvelopeSchema,
    500: errorEnvelopeSchema,
    503: errorEnvelopeSchema,
    504: errorEnvelopeSchema,
  };

  router.get(
    "/",
    {
      prefixTrailingSlash: "no-slash",
      schema: {
        tags: ["Problems"],
        querystring: problemListQuerySchema,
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
      const { difficulty, tag, pattern, source, q, cursor, limit } = request.query;
      const result = await catalog.listProblems({
        difficulty: difficulty ?? "",
        tag: tag ?? "",
        pattern: pattern ?? "",
        source: source ?? "",
        q: q ?? "",
        cursor: cursor ?? "",
        limit,
      });
      return {
        data: result.problems.map((problem) => problemSummarySchema.parse(problem)),
        meta: { requestId: request.id, cursor: result.nextCursor || null },
      };
    },
  );

  router.get(
    "/:id",
    {
      schema: {
        tags: ["Problems"],
        params: z.object({ id: problemIdSchema }),
        response: { ...errors, 200: successEnvelope(publicProblemSchema) },
      },
    },
    async (request) => {
      const problem = await catalog.getProblem(request.params.id);
      return success(publicProblemSchema.parse({ ...problem.summary, ...problem }), request.id);
    },
  );
};
