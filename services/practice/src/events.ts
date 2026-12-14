import { SUBJECTS } from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import type { NatsConnection } from "nats";
import type { ExecutionOutbox } from "./repository";

export async function startExecutionPublisher(
  connection: NatsConnection,
  outbox: ExecutionOutbox,
  logger: Logger,
) {
  const name = "EXECUTION_REQUESTS";
  const manager = await connection.jetstreamManager();
  try {
    await manager.streams.info(name);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "404")) throw error;
    await manager.streams.add({ name, subjects: [SUBJECTS.submissionRequested] });
  }

  const js = connection.jetstream();
  let pending: Promise<void> | undefined;
  async function drain() {
    for (const { submissionId } of await outbox.pending()) {
      await js.publish(SUBJECTS.submissionRequested, JSON.stringify({ submissionId }), {
        msgID: submissionId,
        timeout: 1500,
      });
      await outbox.markDelivered(submissionId);
    }
  }
  const timer = setInterval(() => {
    if (pending) return;
    pending = drain()
      .catch((error: unknown) => {
        logger.warn({ err: error }, "execution outbox publish will retry");
      })
      .finally(() => {
        pending = undefined;
      });
  }, 250);

  return async () => {
    clearInterval(timer);
    await pending;
  };
}
