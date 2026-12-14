import { authEnvSchema, baseEnvSchema, booleanFromEnv, loadEnv } from "@leetlab/config";
import { z } from "zod";

export const catalogEnvSchema = baseEnvSchema.merge(authEnvSchema).extend({
  REDIS_URL: z.url().default("redis://localhost:6379"),
  NATS_URL: z.url().default("nats://localhost:4222"),
  S3_ENDPOINT: z.url(),
  S3_REGION: z.string().min(1),
  S3_ACCESS_KEY: z.string().min(1),
  S3_SECRET_KEY: z.string().min(1),
  S3_BUCKET: z.string().min(1),
  S3_FORCE_PATH_STYLE: booleanFromEnv(false),
  CATALOG_VALIDATION_GRPC_URL: z.string().min(1).optional(),
  CATALOG_DATABASE_URL: z.url(),
  CATALOG_GRPC_HOST: z.string().min(1).default("127.0.0.1"),
  CATALOG_GRPC_PORT: z.coerce.number().int().min(1).max(65535).default(50052),
});

export function loadCatalogEnv(source: Record<string, string | undefined> = process.env) {
  return loadEnv(catalogEnvSchema, source);
}
