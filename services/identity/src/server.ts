import { Server, ServerCredentials, type ServerUnaryCall, type sendUnaryData } from "@grpc/grpc-js";
import {
  type ConfirmPasswordResetRequest,
  type ConfirmPasswordResetResponse,
  type GetUserRequest,
  type HealthServiceServer,
  HealthServiceService,
  type IdentityServiceServer,
  IdentityServiceService,
  type LoginRequest,
  type LoginResponse,
  type LogoutRequest,
  type LogoutResponse,
  type PingRequest,
  type PingResponse,
  type RefreshRequest,
  type RefreshResponse,
  type RegisterRequest,
  type RegisterResponse,
  type RequestPasswordResetRequest,
  type RequestPasswordResetResponse,
  type User,
  type VerifyEmailRequest,
  type VerifyEmailResponse,
} from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import { toServiceError } from "./grpc-errors";
import type { IdentityService } from "./service";

export const SERVICE_NAME = "identity";

export interface CreateIdentityServerOptions {
  service: IdentityService;
  logger?: Logger;
}

function toProtoUser(user: {
  id: string;
  email: string;
  name: string;
  role: string;
  isVerified: boolean;
  createdAt: string;
}): User {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    isVerified: user.isVerified,
    createdAt: user.createdAt,
  };
}

export function createIdentityServer(options: CreateIdentityServerOptions): Server {
  const server = new Server();
  const { service, logger } = options;

  const health: HealthServiceServer = {
    ping(
      call: ServerUnaryCall<PingRequest, PingResponse>,
      callback: sendUnaryData<PingResponse>,
    ): void {
      callback(null, {
        message: `pong:${call.request.message}`,
        service: SERVICE_NAME,
        timestamp: new Date().toISOString(),
      });
    },
  };

  const identity: IdentityServiceServer = {
    register(
      call: ServerUnaryCall<RegisterRequest, RegisterResponse>,
      callback: sendUnaryData<RegisterResponse>,
    ): void {
      service
        .register({
          email: call.request.email,
          name: call.request.name,
          password: call.request.password,
        })
        .then((result) =>
          callback(null, {
            userId: result.userId,
            verificationRequired: result.verificationRequired,
            debugVerificationToken: result.debugVerificationToken ?? "",
          }),
        )
        .catch((error) => callback(toServiceError(error)));
    },

    verifyEmail(
      call: ServerUnaryCall<VerifyEmailRequest, VerifyEmailResponse>,
      callback: sendUnaryData<VerifyEmailResponse>,
    ): void {
      service
        .verifyEmail({ token: call.request.token })
        .then((result) => callback(null, { userId: result.userId }))
        .catch((error) => callback(toServiceError(error)));
    },

    login(
      call: ServerUnaryCall<LoginRequest, LoginResponse>,
      callback: sendUnaryData<LoginResponse>,
    ): void {
      service
        .login(
          { email: call.request.email, password: call.request.password },
          call.request.userAgent,
          call.request.ipHash,
        )
        .then((result) =>
          callback(null, {
            userId: result.userId,
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            accessExpiresAt: result.accessExpiresAt.toISOString(),
            refreshExpiresAt: result.refreshExpiresAt.toISOString(),
            user: toProtoUser(result.user),
          }),
        )
        .catch((error) => callback(toServiceError(error)));
    },

    refresh(
      call: ServerUnaryCall<RefreshRequest, RefreshResponse>,
      callback: sendUnaryData<RefreshResponse>,
    ): void {
      service
        .refresh(call.request.refreshToken, call.request.userAgent, call.request.ipHash)
        .then((result) =>
          callback(null, {
            userId: result.userId,
            accessToken: result.accessToken,
            refreshToken: result.refreshToken,
            accessExpiresAt: result.accessExpiresAt.toISOString(),
            refreshExpiresAt: result.refreshExpiresAt.toISOString(),
          }),
        )
        .catch((error) => callback(toServiceError(error)));
    },

    logout(
      call: ServerUnaryCall<LogoutRequest, LogoutResponse>,
      callback: sendUnaryData<LogoutResponse>,
    ): void {
      service
        .logout(call.request.refreshToken)
        .then(() => callback(null, {}))
        .catch((error) => callback(toServiceError(error)));
    },

    getUser(call: ServerUnaryCall<GetUserRequest, User>, callback: sendUnaryData<User>): void {
      service
        .getUser(call.request.userId)
        .then((user) => callback(null, toProtoUser(user)))
        .catch((error) => callback(toServiceError(error)));
    },

    requestPasswordReset(
      call: ServerUnaryCall<RequestPasswordResetRequest, RequestPasswordResetResponse>,
      callback: sendUnaryData<RequestPasswordResetResponse>,
    ): void {
      service
        .requestPasswordReset({ email: call.request.email })
        .then((result) =>
          callback(null, {
            accepted: result.accepted,
            debugResetToken: result.debugResetToken ?? "",
          }),
        )
        .catch((error) => callback(toServiceError(error)));
    },

    confirmPasswordReset(
      call: ServerUnaryCall<ConfirmPasswordResetRequest, ConfirmPasswordResetResponse>,
      callback: sendUnaryData<ConfirmPasswordResetResponse>,
    ): void {
      service
        .confirmPasswordReset({
          token: call.request.token,
          password: call.request.newPassword,
        })
        .then(() => callback(null, {}))
        .catch((error) => callback(toServiceError(error)));
    },
  };

  server.addService(HealthServiceService, health);
  server.addService(IdentityServiceService, identity);

  if (logger) {
    logger.info("identity gRPC services registered");
  }

  return server;
}

export function bindServer(server: Server, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.bindAsync(address, ServerCredentials.createInsecure(), (error, port) => {
      if (error) {
        reject(error);
        return;
      }
      resolve(port);
    });
  });
}
