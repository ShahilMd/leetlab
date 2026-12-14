import { type Metadata, Server, ServerCredentials, type sendUnaryData } from "@grpc/grpc-js";
import { type AccessTokenConfig, verifyAccessToken } from "@leetlab/auth";
import {
  problemIdSchema,
  type SubmissionServiceServer,
  SubmissionServiceService,
  submissionHistoryQuerySchema,
  submissionRequestSchema,
} from "@leetlab/contracts";
import { AppError } from "@leetlab/errors";
import { ZodError } from "zod";
import { toServiceError } from "./grpc-errors";
import type { PracticeService } from "./service";

export function createPracticeServer(service: PracticeService, jwt: AccessTokenConfig) {
  const server = new Server();

  async function authenticated<T>(
    metadata: Metadata,
    callback: sendUnaryData<T>,
    action: (userId: string) => Promise<T>,
  ) {
    try {
      const [token] = metadata.get("authorization");
      if (typeof token !== "string" || !token.startsWith("Bearer ")) {
        throw new AppError({ code: "UNAUTHORIZED", message: "Authentication required" });
      }
      const claims = await verifyAccessToken(token.slice(7), jwt).catch(() => {
        throw new AppError({ code: "UNAUTHORIZED", message: "Session expired or invalid" });
      });
      callback(null, await action(problemIdSchema.parse(claims.sub)));
    } catch (error) {
      callback(
        toServiceError(
          error instanceof ZodError
            ? new AppError({ code: "INVALID_ARGUMENT", message: "Invalid submission request" })
            : error,
        ),
      );
    }
  }

  const handlers: SubmissionServiceServer = {
    createSubmission: ({ request, metadata }, done) =>
      authenticated(metadata, done, (userId) =>
        service.createSubmission(userId, submissionRequestSchema.parse(request)),
      ),
    recordPatternView: ({ request, metadata }, done) =>
      authenticated(metadata, done, (userId) =>
        service.recordPatternView(userId, problemIdSchema.parse(request.patternId)),
      ),
    getPatternLearning: ({ request, metadata }, done) =>
      authenticated(metadata, done, (userId) =>
        service.getPatternLearning(userId, problemIdSchema.parse(request.patternId)),
      ),
    getProgress: ({ metadata }, done) =>
      authenticated(metadata, done, (userId) => service.getProgress(userId)),
    getSubmission: ({ request, metadata }, done) =>
      authenticated(metadata, done, (userId) =>
        service.getSubmission(userId, problemIdSchema.parse(request.id)),
      ),
    listProblemSubmissions: ({ request, metadata }, done) =>
      authenticated(metadata, done, (userId) => {
        const query = submissionHistoryQuerySchema.parse({
          cursor: request.cursor || undefined,
          limit: request.limit || undefined,
        });
        return service.listProblemSubmissions(
          userId,
          problemIdSchema.parse(request.problemId),
          query.cursor,
          query.limit,
        );
      }),
  };
  server.addService(SubmissionServiceService, handlers);
  return server;
}

export function bindServer(server: Server, address: string): Promise<number> {
  return new Promise((resolve, reject) =>
    server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => {
      if (error) reject(error);
      else resolve(port);
    }),
  );
}
