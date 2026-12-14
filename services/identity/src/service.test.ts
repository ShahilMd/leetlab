import { hashToken } from "@leetlab/auth";
import { AppError } from "@leetlab/errors";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryEventPublisher } from "./events";
import { MemoryIdentityRepository } from "./repository/memory";
import { IdentityService } from "./service";

const jwt = {
  secret: "identity-test-secret-that-is-at-least-32-chars",
  issuer: "leetlab-test",
  audience: "leetlab-test-web",
};

const PASSWORD = "CorrectHorseBattery1";

function makeService(): {
  service: IdentityService;
  repository: MemoryIdentityRepository;
  publisher: MemoryEventPublisher;
} {
  const repository = new MemoryIdentityRepository();
  const publisher = new MemoryEventPublisher();
  const service = new IdentityService({
    repository,
    publisher,
    jwt,
    accessTtlSeconds: 900,
    refreshTtlSeconds: 30 * 24 * 60 * 60,
    verificationTtlSeconds: 24 * 60 * 60,
    resetTtlSeconds: 60 * 60,
    exposeDevTokens: true,
  });

  return { service, repository, publisher };
}

async function createVerifiedUser(
  service: IdentityService,
): Promise<{ userId: string; email: string }> {
  const email = "ada@example.com";
  const registered = await service.register({ email, name: "Ada", password: PASSWORD });
  await service.verifyEmail({ token: registered.debugVerificationToken });
  return { userId: registered.userId, email };
}

describe("identity service", () => {
  let service: IdentityService;
  let repository: MemoryIdentityRepository;
  let publisher: MemoryEventPublisher;

  beforeEach(() => {
    ({ service, repository, publisher } = makeService());
  });

  it("registers, verifies and logs in a user", async () => {
    const registered = await service.register({
      email: " Ada@Example.com ",
      name: "Ada Lovelace",
      password: PASSWORD,
    });

    expect(registered.userId).toBeTruthy();
    expect(registered.verificationRequired).toBe(true);
    expect(registered.debugVerificationToken).toBeTruthy();

    const stored = repository.users.get(registered.userId);
    expect(stored?.email).toBe("ada@example.com");
    expect(stored?.isVerified).toBe(false);
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored?.passwordHash).not.toContain(PASSWORD);

    await service.verifyEmail({ token: registered.debugVerificationToken });

    const login = await service.login(
      { email: "ada@example.com", password: PASSWORD },
      "vitest",
      "ip-hash",
    );

    expect(login.user.email).toBe("ada@example.com");
    expect(login.accessToken.split(".")).toHaveLength(3);
    expect(login.refreshToken).toHaveLength(43);
    expect(login.accessExpiresAt.getTime()).toBeGreaterThan(Date.now());

    const session = await repository.findSessionByHash(hashToken(login.refreshToken));
    expect(session?.refreshTokenHash).toBe(hashToken(login.refreshToken));
    expect(session?.refreshTokenHash).not.toBe(login.refreshToken);

    const me = await service.getUser(login.userId);
    expect(me).toMatchObject({ email: "ada@example.com", name: "Ada Lovelace", role: "USER" });
  });

  it("publishes registration and verification events", async () => {
    const registered = await service.register({
      email: "events@example.com",
      name: "Events",
      password: PASSWORD,
    });
    await service.verifyEmail({ token: registered.debugVerificationToken });

    expect(publisher.events.map((event) => event.subject)).toEqual(
      expect.arrayContaining([
        "leetlab.identity.user.registered.v1",
        "leetlab.notification.email.requested.v1",
        "leetlab.identity.user.verified.v1",
      ]),
    );

    const email = publisher.events.find(
      (event) => event.subject === "leetlab.notification.email.requested.v1",
    );
    expect(email?.payload.vars).toMatchObject({ token: registered.debugVerificationToken });
  });

  it("rejects a duplicate registration", async () => {
    const input = { email: "dup@example.com", name: "Dup", password: PASSWORD };
    await service.register(input);

    await expect(service.register(input)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("rejects an unverified login", async () => {
    await service.register({ email: "pending@example.com", name: "Pending", password: PASSWORD });

    await expect(
      service.login({ email: "pending@example.com", password: PASSWORD }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("rejects a wrong password and an unknown email with the same error", async () => {
    const { email } = await createVerifiedUser(service);

    const wrongPassword = service.login({ email, password: "WrongPassword123" });
    const unknownEmail = service.login({ email: "nobody@example.com", password: PASSWORD });

    await expect(wrongPassword).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(unknownEmail).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(wrongPassword).rejects.toHaveProperty("message", "Invalid email or password");
  });

  it("rejects an invalid verification token", async () => {
    await expect(service.verifyEmail({ token: "not-a-real-token-value" })).rejects.toBeInstanceOf(
      AppError,
    );
    await expect(service.verifyEmail({ token: "not-a-real-token-value" })).rejects.toMatchObject({
      code: "INVALID_ARGUMENT",
    });
  });

  it("does not consume an expired verification token", async () => {
    const registered = await service.register({
      email: "expired@example.com",
      name: "Expired",
      password: PASSWORD,
    });

    for (const token of repository.verificationTokens.values()) {
      token.expiresAt = new Date(Date.now() - 1_000);
    }

    await expect(
      service.verifyEmail({ token: registered.debugVerificationToken }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  it("rotates refresh tokens and revokes the family on replay", async () => {
    const { email } = await createVerifiedUser(service);
    const login = await service.login({ email, password: PASSWORD });

    const refreshed = await service.refresh(login.refreshToken);
    expect(refreshed.refreshToken).not.toBe(login.refreshToken);

    const oldSession = await repository.findSessionByHash(hashToken(login.refreshToken));
    expect(oldSession?.revokedAt).toBeInstanceOf(Date);
    expect(oldSession?.replacedBySessionId).toBeTruthy();

    await expect(service.refresh(login.refreshToken)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // The replacement token belongs to the same family and must be revoked too.
    await expect(service.refresh(refreshed.refreshToken)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    const reuseAudit = repository.auditLogs.find(
      (entry) => entry.action === "identity.session.reuse_detected",
    );
    expect(reuseAudit).toBeTruthy();
  });

  it("rejects a refresh token that was never issued", async () => {
    await expect(service.refresh("x".repeat(43))).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("revokes the session on logout", async () => {
    const { email } = await createVerifiedUser(service);
    const login = await service.login({ email, password: PASSWORD });

    await service.logout(login.refreshToken);

    const session = await repository.findSessionByHash(hashToken(login.refreshToken));
    expect(session?.revokedAt).toBeInstanceOf(Date);
    await expect(service.refresh(login.refreshToken)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("resets the password, revokes sessions and rejects the old password", async () => {
    const { email } = await createVerifiedUser(service);
    const login = await service.login({ email, password: PASSWORD });

    const requested = await service.requestPasswordReset({ email });
    expect(requested.accepted).toBe(true);
    expect(requested.debugResetToken).toBeTruthy();

    await service.confirmPasswordReset({
      token: requested.debugResetToken,
      password: "BrandNewPassword1",
    });

    await expect(service.login({ email, password: PASSWORD })).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(service.refresh(login.refreshToken)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    const newLogin = await service.login({ email, password: "BrandNewPassword1" });
    expect(newLogin.user.email).toBe(email);
  });

  it("does not reveal whether a password reset email exists", async () => {
    const result = await service.requestPasswordReset({ email: "missing@example.com" });

    expect(result).toEqual({ accepted: true, debugResetToken: undefined });
    expect(
      publisher.events.some((event) => event.subject === "leetlab.notification.email.requested.v1"),
    ).toBe(false);
  });

  it("rejects an invalid reset token", async () => {
    await expect(
      service.confirmPasswordReset({ token: "not-a-valid-reset-token", password: PASSWORD }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  it("validates input before touching the database", async () => {
    await expect(
      service.register({ email: "not-an-email", name: "", password: "short" }),
    ).rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
    expect(repository.users.size).toBe(0);
  });

  it("returns NOT_FOUND for an unknown user id", async () => {
    await expect(service.getUser("00000000-0000-0000-0000-000000000000")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
