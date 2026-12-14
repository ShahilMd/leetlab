import { AppError } from "@leetlab/errors";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { success } from "../helpers";
import type { IdentityClient } from "../identity-client";
import { errorResponses } from "../schemas";

const liveResponseSchema = z.object({ status: z.literal("ok") });
const readyResponseSchema = z.object({
  status: z.literal("ok"),
  dependencies: z.object({ identity: z.string(), catalog: z.string().optional() }),
});
const pingBodySchema = z.object({
  message: z.string().min(1).max(200).default("ping"),
});
const pingResponseSchema = z.object({
  data: z.object({
    message: z.string(),
    service: z.string(),
    timestamp: z.string(),
  }),
  meta: z.object({ requestId: z.string() }),
});

export interface HealthRoutesOptions {
  identity: Pick<IdentityClient, "ping">;
  catalogPing?: IdentityClient["ping"];
}

export const healthRoutes: FastifyPluginAsyncZod<HealthRoutesOptions> = async (app, options) => {
  app.get(
    "/health/live",
    {
      schema: {
        tags: ["health"],
        description: "Process liveness. Never touches dependencies.",
        response: { 200: liveResponseSchema },
      },
    },
    async () => ({ status: "ok" as const }),
  );

  app.get(
    "/health/ready",
    {
      schema: {
        tags: ["health"],
        description: "Readiness including identity and the configured catalog gRPC dependency.",
        response: { 200: readyResponseSchema, 503: errorResponses[500] },
      },
    },
    async () => {
      try {
        const [identity, catalog] = await Promise.all([
          options.identity.ping("ready"),
          options.catalogPing?.("ready"),
        ]);
        return {
          status: "ok" as const,
          dependencies: { identity: identity.service, catalog: catalog?.service },
        };
      } catch (error) {
        throw new AppError({
          code: "UNAVAILABLE",
          message: "Gateway dependency is not ready",
          cause: error,
        });
      }
    },
  );

  app.post(
    "/api/v1/health/ping",
    {
      schema: {
        tags: ["health"],
        description: "Typed ping proxied to identity over gRPC.",
        body: pingBodySchema,
        response: { 200: pingResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      const response = await options.identity.ping(request.body.message);
      return success(
        {
          message: response.message,
          service: response.service,
          timestamp: response.timestamp,
        },
        request.id,
      );
    },
  );
};
