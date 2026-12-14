import { AppError } from "@leetlab/errors";
import type { FastifyInstance } from "fastify";
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
} from "fastify-type-provider-zod";

const BODY_LIMIT_BYTES = 1_048_576;

export function registerErrorHandling(app: FastifyInstance): void {
  app.setNotFoundHandler((request, reply) => {
    const error = new AppError({ code: "NOT_FOUND", message: `No route for ${request.url}` });
    reply.status(error.statusCode).send(error.toJSON(request.id));
  });

  app.setErrorHandler((error, request, reply) => {
    if (hasZodFastifySchemaValidationErrors(error)) {
      const details = error.validation.map((issue) => issue.message);
      const appError = new AppError({
        code: "INVALID_ARGUMENT",
        message: "Invalid request",
        details,
        cause: error,
      });
      reply.status(appError.statusCode).send(appError.toJSON(request.id));
      return;
    }

    if (isResponseSerializationError(error)) {
      request.log.error({ err: error }, "response serialization failed");
      const appError = new AppError({ code: "INTERNAL", message: "Internal server error" });
      reply.status(appError.statusCode).send(appError.toJSON(request.id));
      return;
    }

    if (error instanceof AppError) {
      if (error.statusCode >= 500) request.log.error({ err: error }, "request failed");
      reply.status(error.statusCode).send(error.toJSON(request.id));
      return;
    }

    const candidate = error as {
      statusCode?: number;
      message?: string;
      error?: { code?: string; message?: string; details?: unknown };
    };
    const statusCode = typeof candidate.statusCode === "number" ? candidate.statusCode : 500;

    if (statusCode === 429 || candidate.error?.code === "RESOURCE_EXHAUSTED") {
      const appError = new AppError({
        code: "RESOURCE_EXHAUSTED",
        message: candidate.error?.message ?? candidate.message ?? "Too many requests",
        details: candidate.error?.details ?? null,
      });
      reply.status(429).send(appError.toJSON(request.id));
      return;
    }

    if (statusCode === 413) {
      const appError = new AppError({
        code: "INVALID_ARGUMENT",
        message: `Request body exceeds ${BODY_LIMIT_BYTES} bytes`,
      });
      reply.status(appError.statusCode).send(appError.toJSON(request.id));
      return;
    }

    if (statusCode === 415) {
      const appError = new AppError({
        code: "INVALID_ARGUMENT",
        message: "Unsupported media type",
      });
      reply.status(appError.statusCode).send(appError.toJSON(request.id));
      return;
    }

    if (statusCode >= 400 && statusCode < 500) {
      const appError = new AppError({
        code: "INVALID_ARGUMENT",
        message: candidate.message ?? "Request failed",
        cause: error,
      });
      reply.status(appError.statusCode).send(appError.toJSON(request.id));
      return;
    }

    request.log.error({ err: error }, "unhandled request error");
    const appError = new AppError({ code: "INTERNAL", message: "Internal server error" });
    reply.status(appError.statusCode).send(appError.toJSON(request.id));
  });
}
