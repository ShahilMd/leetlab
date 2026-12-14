import {
  type CallOptions,
  type ClientUnaryCall,
  credentials,
  Metadata,
  type ServiceError,
} from "@grpc/grpc-js";
import {
  HealthServiceClient,
  IdentityServiceClient,
  type LoginRequest,
  type LoginResponse,
  type PingResponse,
  type RegisterRequest,
  type RegisterResponse,
  type User,
} from "@leetlab/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryEventPublisher } from "./events";
import { MemoryIdentityRepository } from "./repository/memory";
import { bindServer, createIdentityServer } from "./server";
import { IdentityService } from "./service";

const server = createIdentityServer({
  service: new IdentityService({
    repository: new MemoryIdentityRepository(),
    publisher: new MemoryEventPublisher(),
    jwt: {
      secret: "server-test-secret-that-is-at-least-32-chars",
      issuer: "leetlab-test",
      audience: "leetlab-test-web",
    },
    accessTtlSeconds: 900,
    refreshTtlSeconds: 30 * 24 * 60 * 60,
    verificationTtlSeconds: 24 * 60 * 60,
    resetTtlSeconds: 60 * 60,
    exposeDevTokens: true,
  }),
});

let port: number;
let health: HealthServiceClient;
let identity: IdentityServiceClient;

function call<TRequest, TResponse>(
  method: (
    request: TRequest,
    metadata: Metadata,
    options: Partial<CallOptions>,
    callback: (error: ServiceError | null, response: TResponse) => void,
  ) => ClientUnaryCall,
  request: TRequest,
): Promise<TResponse> {
  return new Promise((resolve, reject) => {
    const invocation: ClientUnaryCall = method(
      request,
      new Metadata(),
      { deadline: Date.now() + 5_000 },
      (error, response) => {
        if (error) {
          reject(error);
          return;
        }
        resolve(response);
      },
    );
    invocation.on("status", () => undefined);
  });
}

beforeAll(async () => {
  port = await bindServer(server, "127.0.0.1:0");
  health = new HealthServiceClient(`127.0.0.1:${port}`, credentials.createInsecure());
  identity = new IdentityServiceClient(`127.0.0.1:${port}`, credentials.createInsecure());
});

afterAll(async () => {
  health.close();
  identity.close();
  await new Promise<void>((resolve) => server.tryShutdown(() => resolve()));
});

describe("identity gRPC server", () => {
  it("answers health", async () => {
    const response = await call<{ message: string }, PingResponse>(health.ping.bind(health), {
      message: "slice-1",
    });

    expect(response.message).toBe("pong:slice-1");
    expect(response.service).toBe("identity");
  });

  it("runs register → verify → login over gRPC", async () => {
    const registered = await call<RegisterRequest, RegisterResponse>(
      identity.register.bind(identity),
      { email: "grpc@example.com", name: "GRPC", password: "CorrectHorseBattery1" },
    );

    expect(registered.userId).toBeTruthy();
    expect(registered.verificationRequired).toBe(true);
    expect(registered.debugVerificationToken).toBeTruthy();

    await call(identity.verifyEmail.bind(identity), { token: registered.debugVerificationToken });

    const login = await call<LoginRequest, LoginResponse>(identity.login.bind(identity), {
      email: "grpc@example.com",
      password: "CorrectHorseBattery1",
      userAgent: "vitest",
      ipHash: "ip-hash",
    });

    expect(login.accessToken).toBeTruthy();
    expect(login.refreshToken).toBeTruthy();
    expect(login.user?.email).toBe("grpc@example.com");
  });

  it("maps an invalid login to UNAUTHENTICATED", async () => {
    await expect(
      call(identity.login.bind(identity), {
        email: "missing@example.com",
        password: "WrongPassword123",
        userAgent: "",
        ipHash: "",
      }),
    ).rejects.toMatchObject({ code: 16 });
  });

  it("returns a user over gRPC", async () => {
    const registered = await call<RegisterRequest, RegisterResponse>(
      identity.register.bind(identity),
      { email: "get@example.com", name: "Get", password: "CorrectHorseBattery1" },
    );

    const user = await call<{ userId: string }, User>(identity.getUser.bind(identity), {
      userId: registered.userId,
    });

    expect(user.email).toBe("get@example.com");
    expect(user.isVerified).toBe(false);
  });
});
