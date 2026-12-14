import { randomUUID } from "node:crypto";
import { STREAMS, SUBJECTS, type Subject } from "@leetlab/contracts";
import type { Logger } from "@leetlab/observability";
import {
  connect,
  type JetStreamClient,
  type NatsConnection,
  RetentionPolicy,
  StorageType,
} from "nats";

export type EmailTemplate = "verify-email" | "password-reset";

export interface EmailRequest {
  template: EmailTemplate;
  to: string;
  userId: string;
  vars: Record<string, string>;
}

export interface PlatformEventPublisher {
  publish(subject: Subject, payload: Record<string, unknown>): Promise<void>;
  publishEmail(request: EmailRequest): Promise<void>;
  close(): Promise<void>;
}

export interface RecordedEvent {
  subject: Subject;
  payload: Record<string, unknown>;
}

/**
 * Test publisher that records every event. Also used by services started
 * without NATS in local unit tests.
 */
export class MemoryEventPublisher implements PlatformEventPublisher {
  readonly events: RecordedEvent[] = [];

  async publish(subject: Subject, payload: Record<string, unknown>): Promise<void> {
    this.events.push({ subject, payload });
  }

  async publishEmail(request: EmailRequest): Promise<void> {
    await this.publish(SUBJECTS.emailRequested, {
      template: request.template,
      to: request.to,
      userId: request.userId,
      vars: request.vars,
      requestedAt: new Date().toISOString(),
    });
  }

  async close(): Promise<void> {
    // Nothing to release.
  }
}

async function ensureStream(
  connection: NatsConnection,
  stream: { name: string; subjects: readonly string[] },
): Promise<void> {
  const manager = await connection.jetstreamManager();

  try {
    await manager.streams.info(stream.name);
  } catch {
    await manager.streams.add({
      name: stream.name,
      subjects: [...stream.subjects],
      retention: RetentionPolicy.Limits,
      storage: StorageType.File,
    });
  }
}

export interface NatsPublisherOptions {
  url: string;
  logger: Logger;
}

export async function createNatsEventPublisher(
  options: NatsPublisherOptions,
): Promise<PlatformEventPublisher> {
  const connection = await connect({
    servers: options.url,
    name: "identity-service",
    maxReconnectAttempts: -1,
    reconnectTimeWait: 1_000,
  });

  for (const stream of Object.values(STREAMS)) {
    await ensureStream(connection, stream);
  }

  const jetstream: JetStreamClient = connection.jetstream();

  const publisher: PlatformEventPublisher = {
    async publish(subject: Subject, payload: Record<string, unknown>): Promise<void> {
      await jetstream.publish(subject, JSON.stringify(payload), {
        msgID: `${subject}:${randomUUID()}`,
      });
    },

    async publishEmail(request: EmailRequest): Promise<void> {
      await publisher.publish(SUBJECTS.emailRequested, {
        template: request.template,
        to: request.to,
        userId: request.userId,
        vars: request.vars,
        requestedAt: new Date().toISOString(),
      });
    },

    async close(): Promise<void> {
      await connection.drain();
    },
  };

  return publisher;
}
