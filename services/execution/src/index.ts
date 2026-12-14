import { S3Client } from "@aws-sdk/client-s3";
import { loadDotenv } from "@leetlab/config";
import { createLogger } from "@leetlab/observability";
import { connect } from "nats";
import { createArtifactStore } from "./adapters/artifact-store";
import { createCodeBox, createJudge0 } from "./adapters/judge0";
import { createExecutionClients } from "./clients";
import { loadExecutionEnv } from "./env";
import { bindServer, createExecutionServer } from "./server";
import { ExecutionService } from "./service";
import { createSubmissionJudge } from "./submission-judge";
import { startExecutionWorker } from "./worker";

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
  const artifacts = createArtifactStore(s3, env.S3_BUCKET);
  const judge =
    env.JUDGE_PROVIDER === "codebox"
      ? createCodeBox(env.CODEBOX_URL ?? "", env.CODEBOX_AUTH_TOKEN ?? "")
      : createJudge0(env.JUDGE0_URL ?? "");
  const service = new ExecutionService(artifacts, judge);
  let shutdownWorker: (() => Promise<void>) | undefined;
  if (env.EXECUTION_PRACTICE_GRPC_URL && env.EXECUTION_CATALOG_GRPC_URL) {
    const clients = createExecutionClients(
      env.EXECUTION_PRACTICE_GRPC_URL,
      env.EXECUTION_CATALOG_GRPC_URL,
      env.EXECUTION_VALIDATION_SECRET,
    );
    const nats = await connect({
      servers: env.NATS_URL,
      name: "execution-worker",
      maxReconnectAttempts: -1,
    });
    const stop = await startExecutionWorker(
      nats,
      clients,
      createSubmissionJudge(clients, artifacts, judge),
      logger,
    );
    shutdownWorker = async () => {
      await stop();
      clients.close();
      await nats.drain();
    };
  }
  const server = createExecutionServer(service, env.EXECUTION_VALIDATION_SECRET, logger);
  const port = await bindServer(server, `${env.EXECUTION_GRPC_HOST}:${env.EXECUTION_GRPC_PORT}`);
  logger.info({ port, judge: env.JUDGE_PROVIDER }, "execution gRPC listening");
  const shutdown = () =>
    server.tryShutdown(() => {
      void (async () => {
        try {
          await shutdownWorker?.();
        } catch (error) {
          logger.error({ err: error }, "execution worker shutdown failed");
          process.exitCode = 1;
        } finally {
          s3.destroy();
        }
      })();
    });
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
} else {
  logger.info("execution is disabled");
}
