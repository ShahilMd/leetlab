import { describe, expect, it } from "vitest";
import { createLogger, startTelemetry } from "./index";

describe("observability", () => {
  it("creates a silent logger for tests", () => {
    const logger = createLogger({ service: "test", level: "silent" });

    expect(() => logger.info({ userId: "u1" }, "hello")).not.toThrow();
  });

  it("keeps telemetry a safe no-op before Slice 6", () => {
    expect(() => startTelemetry("gateway", true)).not.toThrow();
  });
});
