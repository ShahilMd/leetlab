import type { User as IdentityUser, PublicUser } from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import type { GatewayConfig, RateLimits } from "../config";
import {
  clearAuthCookies,
  getRefreshToken,
  getUserAgent,
  hashIp,
  setAuthCookies,
  setCsrfCookie,
  success,
} from "../helpers";
import type { IdentityClient } from "../identity-client";
import {
  csrfResponseSchema,
  errorResponses,
  loginBodySchema,
  loginResponseSchema,
  logoutResponseSchema,
  meResponseSchema,
  passwordResetConfirmBodySchema,
  passwordResetConfirmResponseSchema,
  passwordResetRequestBodySchema,
  passwordResetRequestResponseSchema,
  refreshResponseSchema,
  registerBodySchema,
  registerResponseSchema,
  verifyEmailParamsSchema,
  verifyEmailResponseSchema,
} from "../schemas";

export interface AuthRoutesOptions {
  identity: IdentityClient;
  config: GatewayConfig;
  limits: RateLimits;
}

function toPublicUser(user: IdentityUser | undefined): PublicUser {
  if (!user) {
    throw new AppError({ code: "INTERNAL", message: "Identity returned no user" });
  }
  if (user.role !== "USER" && user.role !== "ADMIN") {
    throw new AppError({ code: "INTERNAL", message: "Identity returned an invalid role" });
  }

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

export const authRoutes: FastifyPluginAsyncZod<AuthRoutesOptions> = async (app, options) => {
  const { identity, config, limits } = options;

  app.get(
    "/csrf",
    {
      schema: {
        tags: ["auth"],
        description: "Issue a CSRF cookie and return the matching double-submit token.",
        response: { 200: csrfResponseSchema },
      },
    },
    async (request, reply) => {
      const token = setCsrfCookie(reply, config);
      return success({ token }, request.id);
    },
  );

  app.post(
    "/register",
    {
      config: { rateLimit: { max: limits.register, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Create an unverified account and enqueue the verification email.",
        body: registerBodySchema,
        response: { 201: registerResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const result = await identity.register(request.body);
      reply.code(201);

      return success(
        {
          userId: result.userId,
          verificationRequired: result.verificationRequired,
          ...(result.debugVerificationToken
            ? { debugVerificationToken: result.debugVerificationToken }
            : {}),
        },
        request.id,
      );
    },
  );

  app.get(
    "/verify-email/:token",
    {
      config: { rateLimit: { max: limits.verifyEmail, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Consume a single-use email verification token.",
        params: verifyEmailParamsSchema,
        response: { 200: verifyEmailResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      const result = await identity.verifyEmail(request.params.token);
      return success({ userId: result.userId }, request.id);
    },
  );

  app.post(
    "/login",
    {
      config: { rateLimit: { max: limits.login, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Authenticate and set httpOnly access and refresh cookies.",
        body: loginBodySchema,
        response: { 200: loginResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const result = await identity.login({
        email: request.body.email,
        password: request.body.password,
        userAgent: getUserAgent(request),
        ipHash: hashIp(request.ip, config.ipHashSecret),
      });

      const user = toPublicUser(result.user);
      setAuthCookies(reply, result, config);

      return success({ user }, request.id);
    },
  );

  app.post(
    "/refresh",
    {
      config: { rateLimit: { max: limits.refresh, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Rotate the refresh token and issue a new access token.",
        response: { 200: refreshResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const refreshToken = getRefreshToken(request, config);
      if (!refreshToken) {
        throw new AppError({ code: "UNAUTHORIZED", message: "Refresh session is missing" });
      }

      try {
        const result = await identity.refresh({
          refreshToken,
          userAgent: getUserAgent(request),
          ipHash: hashIp(request.ip, config.ipHashSecret),
        });
        setAuthCookies(reply, result, config);
        return success({ rotated: true }, request.id);
      } catch (error) {
        clearAuthCookies(reply, config);
        throw error;
      }
    },
  );

  app.post(
    "/logout",
    {
      schema: {
        tags: ["auth"],
        description: "Revoke the current refresh session and clear auth cookies.",
        response: { 200: logoutResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      const refreshToken = getRefreshToken(request, config);
      if (refreshToken) {
        try {
          await identity.logout(refreshToken);
        } catch (error) {
          request.log.warn({ err: error }, "identity logout failed; clearing local cookies anyway");
        }
      }

      clearAuthCookies(reply, config);
      return success({ loggedOut: true }, request.id);
    },
  );

  app.get(
    "/me",
    {
      preHandler: [app.authenticate],
      schema: {
        tags: ["auth"],
        description: "Return the current user from identity.",
        response: { 200: meResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      if (!request.user) {
        throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
      }
      const identityUser = await identity.getUser(request.user.id);
      return success({ user: toPublicUser(identityUser) }, request.id);
    },
  );

  app.post(
    "/password-reset/request",
    {
      config: { rateLimit: { max: limits.passwordReset, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Request a password reset. Always reports acceptance.",
        body: passwordResetRequestBodySchema,
        response: { 200: passwordResetRequestResponseSchema, ...errorResponses },
      },
    },
    async (request) => {
      const result = await identity.requestPasswordReset(request.body.email);
      return success(
        {
          accepted: result.accepted,
          ...(result.debugResetToken ? { debugResetToken: result.debugResetToken } : {}),
        },
        request.id,
      );
    },
  );

  app.post(
    "/password-reset/confirm",
    {
      config: { rateLimit: { max: limits.passwordReset, timeWindow: "1 minute" } },
      schema: {
        tags: ["auth"],
        description: "Consume a reset token, change the password and revoke all sessions.",
        body: passwordResetConfirmBodySchema,
        response: { 200: passwordResetConfirmResponseSchema, ...errorResponses },
      },
    },
    async (request, reply) => {
      await identity.confirmPasswordReset(request.body.token, request.body.password);
      clearAuthCookies(reply, config);
      return success({ reset: true }, request.id);
    },
  );
};
