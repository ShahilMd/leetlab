import { baseEnvSchema, booleanFromEnv, loadEnv } from "@leetlab/config";
import { z } from "zod";

const base = baseEnvSchema.extend({ EXECUTION_ENABLED: booleanFromEnv(false) });
const enabled = base
  .extend({
    EXECUTION_GRPC_HOST: z.string().min(1).default("127.0.0.1"),
    EXECUTION_GRPC_PORT: z.coerce.number().int().min(1).max(65535).default(50053),
    EXECUTION_VALIDATION_SECRET: z.string().min(32),
    EXECUTION_PRACTICE_GRPC_URL: z.string().min(1).optional(),
    EXECUTION_CATALOG_GRPC_URL: z.string().min(1).optional(),
    NATS_URL: z.string().min(1).default("nats://localhost:4222"),
    JUDGE0_URL: z.url({ protocol: /^https?$/ }),
    S3_ENDPOINT: z.url({ protocol: /^https?$/ }),
    S3_REGION: z.string().min(1),
    S3_BUCKET: z.string().min(1),
    S3_ACCESS_KEY: z.string().min(1),
    S3_SECRET_KEY: z.string().min(1),
    S3_FORCE_PATH_STYLE: booleanFromEnv(false),
  })
  .refine(
    (env) => Boolean(env.EXECUTION_CATALOG_GRPC_URL) === Boolean(env.EXECUTION_PRACTICE_GRPC_URL),
    {
      message: "Configure both execution worker gRPC destinations",
    },
  );

export function loadExecutionEnv(source: Record<string, string | undefined> = process.env) {
  const config = loadEnv(base, source);
  if (!config.EXECUTION_ENABLED) return { enabled: false as const, config };
  return { enabled: true as const, config: loadEnv(enabled, source) };
}
