import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { config } from "dotenv";
import { z } from "zod";

export type EnvSource = Record<string, string | undefined>;

/**
 * Parses a boolean-like environment variable without Zod's coercion trap
 * (`z.coerce.boolean()` treats the string "false" as true).
 */
export function booleanFromEnv(defaultValue: boolean) {
  return z
    .enum(["true", "false", "1", "0"])
    .default(defaultValue ? "true" : "false")
    .transform((value) => value === "true" || value === "1");
}

export const baseEnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  OTEL_ENABLED: booleanFromEnv(false),
  OTEL_EXPORTER_OTLP_ENDPOINT: z.string().url().optional(),
});

export type BaseEnv = z.infer<typeof baseEnvSchema>;

/**
 * JWT settings shared by the identity service (signs) and gateway (verifies).
 * HS256 is the MVP fallback documented in ADR-003; the token contract is
 * algorithm-agnostic so EdDSA can replace it without touching callers.
 */
export const authEnvSchema = z.object({
  AUTH_JWT_SECRET: z.string().min(32, "AUTH_JWT_SECRET must be at least 32 characters"),
  AUTH_JWT_ISSUER: z.string().min(1).default("leetlab"),
  AUTH_JWT_AUDIENCE: z.string().min(1).default("leetlab-web"),
  AUTH_ACCESS_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60),
  AUTH_REFRESH_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(30 * 24 * 60 * 60),
});

export type AuthEnv = z.infer<typeof authEnvSchema>;

/**
 * Validates environment input and fails fast with a readable message.
 */
export function loadEnv<T>(schema: z.ZodType<T>, source: EnvSource = process.env): T {
  const result = schema.safeParse(source);

  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }

  return result.data;
}

/**
 * Finds the nearest `.env` file walking up from `startDir` and loads it.
 * Works for both `pnpm --filter <pkg> dev` (package cwd) and root scripts.
 */
export function loadDotenv(startDir: string = process.cwd()): string | undefined {
  let current = startDir;

  for (let depth = 0; depth < 8; depth += 1) {
    const candidate = join(current, ".env");
    if (existsSync(candidate)) {
      config({ path: candidate, quiet: true });
      return candidate;
    }

    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return undefined;
}
