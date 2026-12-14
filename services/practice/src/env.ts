import { authEnvSchema, baseEnvSchema, loadEnv } from "@leetlab/config";
import { z } from "zod";

const practiceEnvSchema = baseEnvSchema.merge(authEnvSchema).extend({
  EXECUTION_VALIDATION_SECRET: z.string().min(32).optional(),
  PRACTICE_DATABASE_URL: z.url(),
  PRACTICE_GRPC_HOST: z.string().min(1).default("127.0.0.1"),
  PRACTICE_GRPC_PORT: z.coerce.number().int().min(1).max(65_535).default(50_054),
  NATS_URL: z.string().min(1).default("nats://localhost:4222"),
});

export function loadPracticeEnv(source: Record<string, string | undefined> = process.env) {
  return loadEnv(practiceEnvSchema, source);
}
