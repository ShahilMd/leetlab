import { randomUUID } from "node:crypto";
import { cookieNames } from "@leetlab/auth";
import {
  createSubmissionSchema,
  problemIdSchema,
  runSubmissionSchema,
  submissionHistoryQuerySchema,
  submissionIdempotencySchema,
  submissionViewSchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { FastifyRequest } from "fastify";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { success } from "../helpers";
import type { PracticeClient } from "../practice-client";
import { errorResponses, metaSchema, successEnvelope } from "../schemas";

export const submissionRoutes: FastifyPluginAsyncZod<{
  practice: PracticeClient;
  cookieSecure: boolean;
}> = async (app, { practice, cookieSecure }) => {
  const cookie = cookieNames(cookieSecure).access;
  const responses = {
    ...errorResponses,
    404: errorResponses[500],
    503: errorResponses[500],
    504: errorResponses[500],
  };
  const security = [{ cookieAuth: [] }];
  const tags = ["Submissions"];
  const successSchema = successEnvelope(submissionViewSchema);
  const mutationResponse = { ...responses, 202: successSchema };

  function token(request: FastifyRequest) {
    const value = request.cookies[cookie];
    if (!value) throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
    return value;
  }

  app.post(
    "/submissions",
    {
      preHandler: app.authenticate,
      schema: {
        tags,
        security,
        body: createSubmissionSchema,
        headers: z.object({ "idempotency-key": submissionIdempotencySchema }),
        response: mutationResponse,
      },
    },
    async (request, reply) => {
      const submission = await practice.create(
        {
          ...request.body,
          kind: "SUBMIT",
          idempotencyKey: request.headers["idempotency-key"],
        },
        token(request),
      );
      return reply.code(202).send(success(submissionViewSchema.parse(submission), request.id));
    },
  );

  app.post(
    "/executions/run",
    {
      preHandler: app.authenticate,
      schema: {
        tags,
        security,
        body: runSubmissionSchema,
        headers: z.object({ "idempotency-key": submissionIdempotencySchema.optional() }),
        response: mutationResponse,
      },
    },
    async (request, reply) => {
      const submission = await practice.create(
        {
          ...request.body,
          kind: "RUN",
          idempotencyKey: request.headers["idempotency-key"] ?? randomUUID(),
        },
        token(request),
      );
      return reply.code(202).send(success(submissionViewSchema.parse(submission), request.id));
    },
  );

  app.get(
    "/me/progress",
    {
      preHandler: app.authenticate,
      schema: {
        tags,
        security,
        response: {
          ...responses,
          200: successEnvelope(
            z.object({
              solvedCount: z.number().int().nonnegative(),
              patternLoopsCompleted: z.number().int().nonnegative(),
            }),
          ),
        },
      },
    },
    async (request) => success(await practice.progress(token(request)), request.id),
  );

  app.get(
    "/submissions/:id",
    {
      preHandler: app.authenticate,
      schema: {
        tags,
        security,
        params: z.object({ id: problemIdSchema }),
        response: { ...responses, 200: successSchema },
      },
    },
    async (request) =>
      success(
        submissionViewSchema.parse(await practice.get(request.params.id, token(request))),
        request.id,
      ),
  );

  app.get(
    "/problems/:id/submissions",
    {
      preHandler: app.authenticate,
      schema: {
        tags,
        security,
        params: z.object({ id: problemIdSchema }),
        querystring: submissionHistoryQuerySchema,
        response: {
          ...responses,
          200: z.object({
            data: z.array(submissionViewSchema),
            meta: metaSchema.extend({ cursor: problemIdSchema.nullable() }),
          }),
        },
      },
    },
    async (request) => {
      const result = await practice.history(
        {
          problemId: request.params.id,
          cursor: request.query.cursor ?? "",
          limit: request.query.limit,
        },
        token(request),
      );
      return {
        data: result.submissions.map((row) => submissionViewSchema.parse(row)),
        meta: { requestId: request.id, cursor: result.nextCursor || null },
      };
    },
  );
};
