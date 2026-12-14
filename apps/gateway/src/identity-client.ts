import { credentials } from "@grpc/grpc-js";
import {
  type ConfirmPasswordResetResponse,
  HealthServiceClient,
  IdentityServiceClient,
  type LoginRequest,
  type LoginResponse,
  type PingResponse,
  type RefreshRequest,
  type RefreshResponse,
  type RegisterRequest,
  type RegisterResponse,
  type RequestPasswordResetResponse,
  type User,
  type VerifyEmailResponse,
} from "@leetlab/contracts";
import { invoke } from "./grpc-client";

export interface IdentityClient {
  ping(message: string): Promise<PingResponse>;
  register(input: RegisterRequest): Promise<RegisterResponse>;
  verifyEmail(token: string): Promise<VerifyEmailResponse>;
  login(input: LoginRequest): Promise<LoginResponse>;
  refresh(input: RefreshRequest): Promise<RefreshResponse>;
  logout(refreshToken: string): Promise<void>;
  getUser(userId: string): Promise<User>;
  requestPasswordReset(email: string): Promise<RequestPasswordResetResponse>;
  confirmPasswordReset(token: string, newPassword: string): Promise<ConfirmPasswordResetResponse>;
  close(): void;
}

/**
 * The gateway's only door into identity. Every internal call goes through gRPC;
 * no HTTP client exists in the workspace.
 */
export function createIdentityClient(url: string): IdentityClient {
  const health = new HealthServiceClient(url, credentials.createInsecure());
  const identity = new IdentityServiceClient(url, credentials.createInsecure());

  return {
    ping(message: string): Promise<PingResponse> {
      return invoke(
        (request, metadata, options, callback) => {
          return health.ping(request, metadata, options, callback);
        },
        { message },
      );
    },

    register(input: RegisterRequest): Promise<RegisterResponse> {
      return invoke((request, metadata, options, callback) => {
        return identity.register(request, metadata, options, callback);
      }, input);
    },

    verifyEmail(token: string): Promise<VerifyEmailResponse> {
      return invoke(
        (request, metadata, options, callback) => {
          return identity.verifyEmail(request, metadata, options, callback);
        },
        { token },
      );
    },

    login(input: LoginRequest): Promise<LoginResponse> {
      return invoke((request, metadata, options, callback) => {
        return identity.login(request, metadata, options, callback);
      }, input);
    },

    refresh(input: RefreshRequest): Promise<RefreshResponse> {
      return invoke((request, metadata, options, callback) => {
        return identity.refresh(request, metadata, options, callback);
      }, input);
    },

    logout(refreshToken: string): Promise<void> {
      return invoke(
        (request, metadata, options, callback) => {
          return identity.logout(request, metadata, options, callback);
        },
        { refreshToken },
      ).then(() => undefined);
    },

    getUser(userId: string): Promise<User> {
      return invoke(
        (request, metadata, options, callback) => {
          return identity.getUser(request, metadata, options, callback);
        },
        { userId },
      );
    },

    requestPasswordReset(email: string): Promise<RequestPasswordResetResponse> {
      return invoke(
        (request, metadata, options, callback) => {
          return identity.requestPasswordReset(request, metadata, options, callback);
        },
        { email },
      );
    },

    confirmPasswordReset(
      token: string,
      newPassword: string,
    ): Promise<ConfirmPasswordResetResponse> {
      return invoke(
        (request, metadata, options, callback) => {
          return identity.confirmPasswordReset(request, metadata, options, callback);
        },
        { token, newPassword },
      );
    },

    close(): void {
      health.close();
      identity.close();
    },
  };
}
