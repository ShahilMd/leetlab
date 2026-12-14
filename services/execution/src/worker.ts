import { status } from "@grpc/grpc-js";
import {
  type CompleteExecutionRequest,
  type ExecutionJob,
  executionDeadLetterEventSchema,
  executionRequestedEventSchema,
  SUBJECTS,
} from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import { AckPolicy, type JsMsg, type NatsConnection } from "nats";
import type { ExecutionClients } from "./clients";

const requestStream = "EXECUTION_REQUESTS";
const deadLetterStream = "EXECUTION_DEAD_LETTERS";
const deadLetterSubject = SUBJECTS.submissionDeadLetter;
const consumerName = "execution-worker-v1";
const maxAttempts = 3;
const maxInFlight = 4;

function missing(error: unknown) {
  return error instanceof Error && "code" in error && error.code === "404";
}

export async function startExecutionWorker(
  connection: NatsConnection,
  practice: Pick<ExecutionClients, "claim" | "complete">,
  judge: (job: ExecutionJob) => Promise<CompleteExecutionRequest>,
  logger: Logger,
) {
  const manager = await connection.jetstreamManager();
  for (const [name, subject] of [
    [requestStream, SUBJECTS.submissionRequested],
    [deadLetterStream, deadLetterSubject],
  ] as const) {
    try {
      await manager.streams.info(name);
    } catch (error) {
      if (!missing(error)) throw error;
      await manager.streams.add({ name, subjects: [subject] });
    }
  }
  try {
    await manager.consumers.info(requestStream, consumerName);
  } catch (error) {
    if (!missing(error)) throw error;
    await manager.consumers.add(requestStream, {
      durable_name: consumerName,
      filter_subject: SUBJECTS.submissionRequested,
      ack_policy: AckPolicy.Explicit,
      ack_wait: 45_000_000_000,
      max_ack_pending: maxInFlight,
    });
  }
  const js = connection.jetstream();
  const consumer = await js.consumers.get(requestStream, consumerName);
  const messages = await consumer.consume({ max_messages: maxInFlight });

  async function deadLetter(job: ExecutionJob) {
    await js.publish(
      deadLetterSubject,
      JSON.stringify(
        executionDeadLetterEventSchema.parse({
          submissionId: job.id,
          attempts: Math.min(job.delivery, maxAttempts),
          reason: "Judge did not complete the submission",
          failedAt: new Date().toISOString(),
        }),
      ),
      {
        msgID: job.id,
        timeout: 1500,
      },
    );
    await practice.complete({
      id: job.id,
      delivery: job.delivery,
      verdict: "JUDGE_ERROR",
      results: [],
      patternIds: [],
    });
  }

  async function handle(message: JsMsg) {
    let submissionId: string;
    try {
      ({ submissionId } = executionRequestedEventSchema.parse(message.json()));
    } catch {
      message.term();
      return;
    }
    const delivery = message.info.deliveryCount;
    // Separate judge failures from finalization failures. A later delivery can always retry
    // persisting the terminal state, even after all judging attempts are exhausted.
    try {
      const job = await practice.claim(submissionId, delivery);
      if (!job.terminal) {
        if (delivery > maxAttempts) {
          await deadLetter(job);
        } else {
          let result: CompleteExecutionRequest | undefined;
          try {
            result = await judge(job);
          } catch (error) {
            if (delivery < maxAttempts) throw error;
            await deadLetter(job);
          }
          if (result) await practice.complete(result);
        }
      }
      message.ack();
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === status.NOT_FOUND) {
        message.term();
        return;
      }
      logger.warn({ submissionId, delivery }, "execution delivery will retry");
      message.nak(Math.min(500 * 2 ** Math.min(delivery, 6), 20_000));
    }
  }

  const active = new Set<Promise<void>>();
  const consuming = (async () => {
    for await (const message of messages) {
      const task = handle(message).finally(() => active.delete(task));
      active.add(task);
      if (active.size >= maxInFlight) await Promise.race(active);
    }
  })().catch((error: unknown) => logger.error({ err: error }, "execution worker stopped"));

  return async () => {
    messages.stop();
    await consuming;
    await Promise.all(active);
  };
}
