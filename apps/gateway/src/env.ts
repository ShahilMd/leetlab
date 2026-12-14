import { authEnvSchema, baseEnvSchema, booleanFromEnv, loadEnv } from "@leetlab/config";
import { z } from "zod";

const optionalBooleanFromEnv = z
  .enum(["true", "false", "1", "0"])
  .optional()
  .transform((value) => (value === undefined ? undefined : value === "true" || value === "1"));

export const gatewayEnvSchema = baseEnvSchema.merge(authEnvSchema).extend({
  GATEWAY_HOST: z.string().min(1).default("0.0.0.0"),
  GATEWAY_PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
  GATEWAY_CORS_ORIGIN: z.string().default("http://localhost:3000"),
  GATEWAY_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(120),
  GATEWAY_TRUST_PROXY: booleanFromEnv(false),
  // Defaults to secure cookies in production; explicit override for staging.
  GATEWAY_COOKIE_SECURE: optionalBooleanFromEnv,
  GATEWAY_IP_HASH_SECRET: z
    .string()
    .min(32, "GATEWAY_IP_HASH_SECRET must be at least 32 characters"),
  PRACTICE_GRPC_URL: z.string().min(1).optional(),
  CATALOG_GRPC_URL: z.string().min(1).default("localhost:50052"),
  IDENTITY_GRPC_URL: z.string().min(1).default("localhost:50051"),
});

export type GatewayEnv = z.infer<typeof gatewayEnvSchema>;

export function loadGatewayEnv(
  source: Record<string, string | undefined> = process.env,
): GatewayEnv {
  return loadEnv(gatewayEnvSchema, source);
}
