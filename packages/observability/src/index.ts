import pino, { type Logger, type LoggerOptions } from "pino";

export type { Logger } from "pino";

export interface CreateLoggerOptions {
  service: string;
  level?: string;
}

const REDACT_PATHS = [
  "req.headers.cookie",
  "req.headers.authorization",
  "res.headers['set-cookie']",
  "*.password",
  "*.passwordHash",
  "*.token",
  "*.refreshToken",
  "*.secret",
];

/**
 * Structured JSON logger. Logs stay JSON in every environment so local output
 * matches production and no runtime transport resolution is needed.
 */
export function createLogger(options: CreateLoggerOptions): Logger {
  const loggerOptions: LoggerOptions = {
    name: options.service,
    level: options.level ?? "info",
    base: { service: options.service },
    redact: {
      paths: REDACT_PATHS,
      censor: "[REDACTED]",
    },
  };

  return pino(loggerOptions);
}

/**
 * Placeholder for the OpenTelemetry bootstrap wired in Slice 6.
 * Keeping the import surface stable now avoids touching every service later.
 */
export function startTelemetry(_service: string, _enabled: boolean): void {
  // Intentionally a no-op until the OTel collector/exporter slice.
}
