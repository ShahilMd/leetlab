import { SUBJECTS } from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import { context, propagation, SpanStatusCode, trace } from "@opentelemetry/api";
import { type ConsumerMessages, headers, type JetStreamClient, type NatsConnection } from "nats";
import { z } from "zod";
import type { PrismaClient } from "../node_modules/.prisma/catalog-client/index.js";

const streamName = "CATALOG";
const durableName = "catalog-public-cache-v1";
const filterSubject = "leetlab.catalog.problem.>";
const tracer = trace.getTracer("leetlab.catalog");
const eventSchema = z.object({
  problemId: z.uuid(),
  version: z.number().int().nonnegative(),
  operation: z.enum(["publish", "delete"]),
});

async function ensureConsumer(connection: NatsConnection) {
  const manager = await connection.jetstreamManager();
  try {
    await manager.streams.info(streamName);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "404")) throw error;
    await manager.streams.add({ name: streamName, subjects: [filterSubject] });
  }

  try {
    await manager.consumers.info(streamName, durableName);
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "404")) throw error;
    await manager.consumers.add(streamName, {
      durable_name: durableName,
      filter_subject: filterSubject,
      ack_wait: 5_000_000_000,
    });
  }
}

async function publishPending(db: PrismaClient, js: JetStreamClient) {
  const batch = await db.catalogOutbox.findMany({
    where: { deliveredAt: null },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    take: 50,
  });
  for (const row of batch) {
    await tracer.startActiveSpan("catalog.event.publish", async (span) => {
      span.setAttribute("messaging.destination.name", row.subject);
      try {
        const carrier = headers();
        propagation.inject(context.active(), carrier, {
          set: (target, key, value) => target.set(key, value),
        });
        await js.publish(
          row.subject,
          JSON.stringify({
            problemId: row.problemId,
            version: row.version,
            operation: row.operation,
          }),
          { msgID: row.id, headers: carrier, timeout: 2_000 },
        );
        await db.catalogOutbox.updateMany({
          where: { id: row.id, deliveredAt: null },
          data: { deliveredAt: new Date() },
        });
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        throw error;
      } finally {
        span.end();
      }
    });
  }
}

async function consumeInvalidations(
  messages: ConsumerMessages,
  invalidate: () => Promise<void>,
  logger: Logger,
) {
  for await (const message of messages) {
    if (
      message.subject !== SUBJECTS.catalogProblemPublished &&
      message.subject !== SUBJECTS.catalogProblemUpdated
    ) {
      message.ack();
      continue;
    }
    let event: z.infer<typeof eventSchema>;
    try {
      event = eventSchema.parse(message.json());
    } catch {
      logger.warn({ subject: message.subject }, "discarding malformed catalog event");
      message.term();
      continue;
    }
    const parent = propagation.extract(context.active(), message.headers, {
      get: (carrier, key) => carrier?.get(key),
      keys: (carrier) => carrier?.keys() ?? [],
    });
    await tracer.startActiveSpan("catalog.cache.invalidate", {}, parent, async (span) => {
      span.setAttributes({
        "messaging.destination.name": message.subject,
        "catalog.problem.id": event.problemId,
        "catalog.problem.version": event.version,
      });
      try {
        await invalidate();
        logger.info({ ...event, traceId: span.spanContext().traceId }, "catalog cache invalidated");
        message.ack();
      } catch {
        span.setStatus({ code: SpanStatusCode.ERROR });
        message.nak(1_000);
      } finally {
        span.end();
      }
    });
  }
}

export async function startCatalogEvents(
  db: PrismaClient,
  connection: NatsConnection,
  invalidate: () => Promise<void>,
  logger: Logger,
) {
  await ensureConsumer(connection);
  const js = connection.jetstream();
  const consumer = await js.consumers.get(streamName, durableName);
  const messages = await consumer.consume({ max_messages: 10 });
  const consuming = consumeInvalidations(messages, invalidate, logger).catch((error: unknown) =>
    logger.error({ err: error }, "catalog invalidation consumer stopped"),
  );

  let pending: Promise<void> | undefined;
  const poll = () => {
    if (pending) return;
    pending = publishPending(db, js)
      .catch((error: unknown) => {
        logger.warn({ err: error }, "catalog outbox publish will retry");
      })
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(poll, 500);
  timer.unref();
  poll();

  return async () => {
    clearInterval(timer);
    await pending;
    messages.stop();
    await consuming;
  };
}
