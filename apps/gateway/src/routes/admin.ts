import { AppError } from "@leetlab/errors";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { success } from "../helpers";
import { adminPingResponseSchema, errorResponses } from "../schemas";

/**
 * Authorization smoke endpoint. Slice 1 has no admin resources yet, but this
 * route proves that USER tokens cannot reach ADMIN-guarded handlers.
 */
export const adminRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    "/ping",
    {
      preHandler: [app.authenticate, app.requireAdmin],
      schema: {
        tags: ["admin"],
        description: "ADMIN-only guard check.",
        response: { 200: adminPingResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      if (!request.user) {
        throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
      }
      if (request.user.role !== "ADMIN") {
        throw new AppError({ code: "FORBIDDEN", message: "Administrator role required" });
      }

      return success({ ok: true, userId: request.user.id, role: "ADMIN" as const }, request.id);
    },
  );
};
