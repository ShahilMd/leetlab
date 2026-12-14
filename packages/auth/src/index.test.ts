import { describe, expect, it } from "vitest";
import {
  accessCookieOptions,
  cookieNames,
  generateCsrfToken,
  generateOpaqueToken,
  hashToken,
  safeEqual,
  signAccessToken,
  verifyAccessToken,
  verifyCsrfToken,
} from "./index";

const config = {
  secret: "test-secret-that-is-at-least-thirty-two-characters",
  issuer: "leetlab-test",
  audience: "leetlab-test-web",
};

describe("access tokens", () => {
  it("signs and verifies a token with the expected claims", async () => {
    const { token, expiresAt } = await signAccessToken(
      { userId: "user-1", email: "a@example.com", role: "USER" },
      config,
    );

    const claims = await verifyAccessToken(token, config);

    expect(claims.sub).toBe("user-1");
    expect(claims.email).toBe("a@example.com");
    expect(claims.role).toBe("USER");
    expect(claims.issuer).toBe(config.issuer);
    expect(claims.audience).toBe(config.audience);
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("rejects a token signed with another secret", async () => {
    const { token } = await signAccessToken(
      { userId: "user-1", email: "a@example.com", role: "USER" },
      config,
    );

    await expect(
      verifyAccessToken(token, {
        ...config,
        secret: "another-secret-that-is-long-enough-for-hs256",
      }),
    ).rejects.toThrow();
  });

  it("rejects a token for another audience", async () => {
    const { token } = await signAccessToken(
      { userId: "user-1", email: "a@example.com", role: "USER" },
      config,
    );

    await expect(verifyAccessToken(token, { ...config, audience: "other" })).rejects.toThrow();
  });

  it("rejects an already expired token", async () => {
    const { token } = await signAccessToken(
      { userId: "user-1", email: "a@example.com", role: "USER", ttlSeconds: -5 },
      config,
    );

    await expect(verifyAccessToken(token, config)).rejects.toThrow();
  });

  it("refuses weak secrets", async () => {
    await expect(
      signAccessToken(
        { userId: "u", email: "a@example.com", role: "USER" },
        { ...config, secret: "short" },
      ),
    ).rejects.toThrow(/at least 32/);
  });
});

describe("opaque tokens", () => {
  it("generates unique, URL-safe values", () => {
    const first = generateOpaqueToken();
    const second = generateOpaqueToken();

    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it("hashes deterministically without storing the token", () => {
    const token = generateOpaqueToken();
    const hash = hashToken(token);

    expect(hash).toBe(hashToken(token));
    expect(hash).toHaveLength(64);
    expect(hash).not.toBe(token);
  });
});

describe("csrf", () => {
  it("accepts matching cookie and header tokens", () => {
    const token = generateCsrfToken();

    expect(verifyCsrfToken(token, token)).toBe(true);
  });

  it("rejects a missing or mismatched token", () => {
    expect(verifyCsrfToken(undefined, "x")).toBe(false);
    expect(verifyCsrfToken("x", undefined)).toBe(false);
    expect(verifyCsrfToken("x", "y")).toBe(false);
  });
});

describe("cookies", () => {
  it("uses host-prefixed, hardened cookies in secure mode", () => {
    const names = cookieNames(true);

    expect(names.access).toBe("__Host-ll_at");
    expect(names.refresh).toBe("__Host-ll_rt");
    expect(names.csrf).toBe("__Host-ll_csrf");
    expect(accessCookieOptions(true, 900)).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: "lax",
      path: "/",
      maxAge: 900,
    });
  });

  it("uses unprefixed cookies over plain HTTP", () => {
    expect(cookieNames(false).access).toBe("ll_at");
  });

  it("compares strings in constant time semantics", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});
