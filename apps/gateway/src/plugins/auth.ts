import { cookieNames, verifyAccessToken } from "@leetlab/auth";
import type { Role } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { GatewayConfig } from "../config";

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

type AuthPreHandler = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

declare module "fastify" {
  interface FastifyRequest {
    user: AuthUser | null;
  }

  interface FastifyInstance {
    authenticate: AuthPreHandler;
    requireAdmin: AuthPreHandler;
  }
}

export interface AuthOptions {
  config: GatewayConfig;
}

/**
 * The gateway verifies access tokens locally; identity is only consulted on
 * cache misses or for fresh profile data.
 */
export function registerAuth(app: FastifyInstance, options: AuthOptions): void {
  const { config } = options;
  const names = cookieNames(config.cookieSecure);

  app.decorateRequest("user", null);

  app.decorate("authenticate", async (request: FastifyRequest): Promise<void> => {
    const token = request.cookies[names.access];
    if (!token) {
      throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
    }

    try {
      const claims = await verifyAccessToken(token, config.jwt);
      request.user = {
        id: claims.sub,
        email: claims.email,
        role: claims.role,
      };
    } catch {
      throw new AppError({ code: "UNAUTHORIZED", message: "Session expired or invalid" });
    }
  });

  app.decorate("requireAdmin", async (request: FastifyRequest): Promise<void> => {
    if (!request.user) {
      throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
    }
    if (request.user.role !== "ADMIN") {
      throw new AppError({ code: "FORBIDDEN", message: "Administrator role required" });
    }
  });
}
