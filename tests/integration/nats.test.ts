import { SUBJECTS, subjectMatches } from "@leetlab/contracts";
import { AckPolicy, connect, JSONCodec, RetentionPolicy, StorageType } from "nats";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const NATS_URL = process.env.NATS_URL ?? "nats://localhost:4222";
const STREAM = "LEETLAB_SYSTEM";

const codec = JSONCodec<{ message: string }>();

describe("NATS JetStream round trip", () => {
  let nc: Awaited<ReturnType<typeof connect>>;

  beforeAll(async () => {
    nc = await connect({ servers: NATS_URL, timeout: 5_000, name: "leetlab-integration" });
    const jsm = await nc.jetstreamManager();

    try {
      await jsm.streams.info(STREAM);
    } catch {
      await jsm.streams.add({
        name: STREAM,
        subjects: ["system.>"],
        retention: RetentionPolicy.Limits,
        storage: StorageType.File,
      });
    }
  });

  afterAll(async () => {
    await nc?.drain();
  });

  it("matches wildcard subjects from the contract", () => {
    expect(subjectMatches("system.>", SUBJECTS.healthPing)).toBe(true);
    expect(subjectMatches("leetlab.execution.>", SUBJECTS.submissionCompleted)).toBe(true);
    expect(subjectMatches("leetlab.execution.completed.*", SUBJECTS.submissionCompleted)).toBe(
      true,
    );
    expect(subjectMatches("leetlab.execution.>", SUBJECTS.importCompleted)).toBe(false);
  });

  it("publishes and consumes a durable message", async () => {
    const js = nc.jetstream();
    const jsm = await nc.jetstreamManager();
    const subject = `${SUBJECTS.healthPing}.${Date.now()}`;
    const durable = `integration-${Date.now()}`;
    const payload = { message: "slice-0" };

    await js.publish(subject, codec.encode(payload));

    await jsm.consumers.add(STREAM, {
      durable_name: durable,
      ack_policy: AckPolicy.Explicit,
      filter_subject: subject,
    });

    const consumer = await js.consumers.get(STREAM, durable);
    const message = await consumer.next({ expires: 5_000 });

    expect(message).not.toBeNull();
    expect(codec.decode(message?.data as Uint8Array)).toEqual(payload);

    message?.ack();
    await consumer.delete();
  });
});
