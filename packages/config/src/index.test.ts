import { describe, expect, it } from "vitest";
import { baseEnvSchema, booleanFromEnv, loadEnv } from "./index";

describe("config", () => {
  it("applies safe defaults", () => {
    const env = loadEnv(baseEnvSchema, {});

    expect(env.NODE_ENV).toBe("development");
    expect(env.LOG_LEVEL).toBe("info");
    expect(env.OTEL_ENABLED).toBe(false);
  });

  it("parses explicit booleans instead of truthy strings", () => {
    const schema = baseEnvSchema.extend({ FEATURE: booleanFromEnv(true) });

    expect(loadEnv(schema, { FEATURE: "false" }).FEATURE).toBe(false);
    expect(loadEnv(schema, { FEATURE: "1" }).FEATURE).toBe(true);
  });

  it("fails fast with the offending variable name", () => {
    expect(() => loadEnv(baseEnvSchema, { NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });
});
