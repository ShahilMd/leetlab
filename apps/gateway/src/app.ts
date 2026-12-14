import { randomUUID } from "node:crypto";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import swagger from "@fastify/swagger";
import { cookieNames } from "@leetlab/auth";
import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import Fastify from "fastify";
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
} from "fastify-type-provider-zod";
import type { CatalogAdminClient } from "./catalog-admin-client";
import type { CatalogClient } from "./catalog-client";
import { DEFAULT_RATE_LIMITS, type GatewayConfig, type RateLimits } from "./config";
import type { IdentityClient } from "./identity-client";
import type { PatternClient } from "./pattern-client";
import { registerAuth } from "./plugins/auth";
import { registerCsrf } from "./plugins/csrf";
import { registerErrorHandling } from "./plugins/errors";
import type { PracticeClient } from "./practice-client";
import { adminRoutes } from "./routes/admin";
import { authRoutes } from "./routes/auth";
import { catalogAdminRoutes } from "./routes/catalog-admin";
import { healthRoutes } from "./routes/health";
import { patternRoutes } from "./routes/patterns";
import { problemRoutes } from "./routes/problems";
import { submissionRoutes } from "./routes/submissions";

export interface BuildAppOptions {
  patterns?: PatternClient;
  practice?: PracticeClient;
  catalog?: CatalogClient;
  catalogAdmin?: CatalogAdminClient;
  identity: IdentityClient;
  config: GatewayConfig;
  logger?: FastifyBaseLogger;
  rateLimits?: Partial<RateLimits>;
}

export function buildApp(options: BuildAppOptions): FastifyInstance {
  const { config } = options;
  const limits: RateLimits = {
    ...DEFAULT_RATE_LIMITS,
    ...options.rateLimits,
    global: config.rateLimitMax,
  };

  const app = Fastify({
    loggerInstance: options.logger,
    genReqId: () => randomUUID(),
    requestIdHeader: "x-request-id",
    trustProxy: config.trustProxy,
    bodyLimit: 1_048_576,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.register(cors, {
    origin: config.corsOrigin,
    credentials: true,
  });

  app.register(cookie);

  app.register(rateLimit, {
    max: limits.global,
    timeWindow: "1 minute",
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: (request) => ({
      statusCode: 429,
      error: {
        code: "RESOURCE_EXHAUSTED",
        message: "Too many requests",
        details: null,
        requestId: request.id,
      },
    }),
  });

  app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: {
        title: "LeetLab API",
        version: "1.0.0",
        description:
          "Public gateway for LeetLab. Auth uses httpOnly cookies plus a double-submit CSRF token.",
      },
      servers: [{ url: "http://localhost:8080", description: "Local gateway" }],
      components: {
        securitySchemes: {
          cookieAuth: {
            type: "apiKey",
            in: "cookie",
            name: cookieNames(config.cookieSecure).access,
          },
        },
      },
    },
    transform: jsonSchemaTransform,
  });

  registerErrorHandling(app);
  registerAuth(app, { config });
  registerCsrf(app, { config });

  app.addHook("onSend", async (request, reply) => {
    reply.header("x-request-id", request.id);
  });

  app.register(healthRoutes, { identity: options.identity, catalogPing: options.catalog?.ping });
  app.register(authRoutes, {
    prefix: "/api/v1/auth",
    identity: options.identity,
    config,
    limits,
  });
  if (options.catalog) {
    app.register(problemRoutes, { prefix: "/api/v1/problems", catalog: options.catalog });
  }
  if (options.catalogAdmin) {
    app.register(catalogAdminRoutes, {
      prefix: "/api/v1/admin/problems",
      catalog: options.catalogAdmin,
      cookieSecure: config.cookieSecure,
    });
  }
  if (options.practice) {
    app.register(submissionRoutes, {
      prefix: "/api/v1",
      practice: options.practice,
      cookieSecure: config.cookieSecure,
    });
  }
  if (options.patterns) {
    app.register(patternRoutes, {
      prefix: "/api/v1",
      patterns: options.patterns,
      practice: options.practice,
      cookieSecure: config.cookieSecure,
    });
  }
  app.register(adminRoutes, { prefix: "/api/v1/admin" });

  app.get(
    "/openapi.json",
    {
      schema: { hide: true },
    },
    async () => app.swagger(),
  );

  return app;
}
