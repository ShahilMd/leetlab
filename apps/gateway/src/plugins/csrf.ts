import { cookieNames, verifyCsrfToken } from "@leetlab/auth";
import { AppError } from "@leetlab/errors";
import type { FastifyInstance } from "fastify";
import type { GatewayConfig } from "../config";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

const CSRF_EXEMPT_PREFIXES = ["/api/v1/health"];

export interface CsrfOptions {
  config: GatewayConfig;
}

/**
 * Double-submit CSRF protection plus an Origin check on every unsafe request.
 *
 * A token is issued by `GET /api/v1/auth/csrf`. The browser stores it in a
 * readable cookie and echoes it in `x-csrf-token`; an attacker on another origin
 * can send the cookie but cannot read it to set the header.
 */
export function registerCsrf(app: FastifyInstance, options: CsrfOptions): void {
  const { config } = options;
  const names = cookieNames(config.cookieSecure);

  app.addHook("onRequest", async (request) => {
    if (SAFE_METHODS.has(request.method)) return;
    if (CSRF_EXEMPT_PREFIXES.some((prefix) => request.url.startsWith(prefix))) return;

    const origin = request.headers.origin;
    if (origin !== undefined && origin !== config.corsOrigin) {
      throw new AppError({ code: "FORBIDDEN", message: "Origin is not allowed" });
    }

    const cookieToken = request.cookies[names.csrf];
    const header = request.headers["x-csrf-token"];
    const headerToken = Array.isArray(header) ? header[0] : header;

    if (!verifyCsrfToken(cookieToken, headerToken)) {
      throw new AppError({
        code: "FORBIDDEN",
        message: "Missing or invalid CSRF token. Fetch /api/v1/auth/csrf first.",
      });
    }
  });
}
