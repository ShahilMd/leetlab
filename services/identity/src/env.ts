import { authEnvSchema, baseEnvSchema, booleanFromEnv, loadEnv } from "@leetlab/config";
import { z } from "zod";

export const identityEnvSchema = baseEnvSchema.merge(authEnvSchema).extend({
  IDENTITY_GRPC_HOST: z.string().min(1).default("0.0.0.0"),
  IDENTITY_GRPC_PORT: z.coerce.number().int().min(1).max(65_535).default(50_051),

  DATABASE_URL: z.string().min(1),
  NATS_URL: z.string().min(1).default("nats://localhost:4222"),

  AUTH_VERIFICATION_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(24 * 60 * 60),
  AUTH_RESET_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .default(60 * 60),
  // Returns verification/reset tokens in gRPC responses so local E2E tests and
  // the dev UI work without an email provider. Must stay false in production.
  AUTH_EXPOSE_DEV_TOKENS: booleanFromEnv(false),
});

export type IdentityEnv = z.infer<typeof identityEnvSchema>;

export function loadIdentityEnv(
  source: Record<string, string | undefined> = process.env,
): IdentityEnv {
  return loadEnv(identityEnvSchema, source);
}
