import { S3Client } from "@aws-sdk/client-s3";
import { loadDotenv } from "@leetlab/config";
import { createLogger } from "@leetlab/observability";
import { createArtifactStore } from "./adapters/artifact-store";
import { createJudge0 } from "./adapters/judge0";
import { loadExecutionEnv } from "./env";
import { bindServer, createExecutionServer } from "./server";
import { ExecutionService } from "./service";

loadDotenv();

const runtime = loadExecutionEnv();
const logger = createLogger({ service: "execution", level: runtime.config.LOG_LEVEL });

if (runtime.enabled) {
  const env = runtime.config;
  const s3 = new S3Client({
    endpoint: env.S3_ENDPOINT,
    region: env.S3_REGION,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
  });
  const service = new ExecutionService(
    createArtifactStore(s3, env.S3_BUCKET),
    createJudge0(env.JUDGE0_URL),
  );
  const server = createExecutionServer(service, env.EXECUTION_VALIDATION_SECRET, logger);
  const port = await bindServer(server, `${env.EXECUTION_GRPC_HOST}:${env.EXECUTION_GRPC_PORT}`);
  logger.info({ port }, "execution gRPC listening");
  const shutdown = () => server.tryShutdown(() => s3.destroy());
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} else {
  logger.info("execution is disabled");
}
