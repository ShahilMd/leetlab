import { describe, expect, it } from "vitest";
import { AppError, isAppError, toPublicError } from "./index";

describe("errors", () => {
  it("maps codes to HTTP statuses", () => {
    expect(new AppError({ code: "NOT_FOUND", message: "missing" }).statusCode).toBe(404);
    expect(new AppError({ code: "RESOURCE_EXHAUSTED", message: "slow down" }).statusCode).toBe(429);
  });

  it("preserves a cause and details", () => {
    const cause = new Error("root cause");
    const error = new AppError({
      code: "INTERNAL",
      message: "wrapped",
      details: { field: "code" },
      cause,
    });

    expect(error.cause).toBe(cause);
    expect(error.details).toEqual({ field: "code" });
  });

  it("does not leak unknown errors to clients", () => {
    const payload = toPublicError(new Error("database password in message"), "req-1");

    expect(payload.error.code).toBe("INTERNAL");
    expect(payload.error.message).toBe("Internal server error");
    expect(payload.error.requestId).toBe("req-1");
    expect(payload).not.toHaveProperty("meta");
  });

  it("narrows AppError", () => {
    expect(isAppError(new AppError({ code: "UNAVAILABLE", message: "down" }))).toBe(true);
    expect(isAppError(new Error("plain"))).toBe(false);
  });
});
