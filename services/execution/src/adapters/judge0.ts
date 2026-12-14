import { setTimeout as delay } from "node:timers/promises";
import { AppError } from "@leetlab/errors";
import { z } from "zod";
import { judge0Languages, type Language } from "../languages";

export interface JudgeCase {
  language: Language;
  code: string;
  stdin: string;
  expectedOutput?: string;
}

export interface JudgeResult {
  verdict:
    | "ACCEPTED"
    | "WRONG_ANSWER"
    | "COMPILATION_ERROR"
    | "TIME_LIMIT_EXCEEDED"
    | "RUNTIME_ERROR"
    | "COMPLETED";
  stdout?: string;
  runtimeMs?: number;
  memoryKb?: number;
}

export interface Judge {
  runBatch(cases: JudgeCase[], signal: AbortSignal): Promise<JudgeResult[]>;
}

const tokensSchema = z.array(z.object({ token: z.string().uuid() }));
const resultsSchema = z.object({
  submissions: z.array(
    z.object({
      token: z.string().uuid(),
      stdout: z.string().nullable(),
      time: z.string().nullable().optional(),
      memory: z.number().int().nonnegative().nullable().optional(),
      status: z.object({ id: z.number().int() }),
    }),
  ),
});

function base64(value: string) {
  return Buffer.from(value, "utf8").toString("base64");
}

function normalize(output: string) {
  return output.replaceAll("\r\n", "\n").trimEnd();
}

export function createJudge0(url: string): Judge {
  return createJudgeApi(url, { base64Encoded: true });
}

export function createCodeBox(url: string, token: string): Judge {
  const endpoint = new URL(url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname);
  if (!token || (endpoint.protocol !== "https:" && !(loopback && endpoint.protocol === "http:"))) {
    throw new Error("CodeBox requires an auth token and HTTPS or a loopback HTTP tunnel");
  }
  return createJudgeApi(url, { base64Encoded: false, authToken: token });
}

function createJudgeApi(
  url: string,
  config: { base64Encoded: boolean; authToken?: string },
): Judge {
  const encode = config.base64Encoded ? base64 : (value: string) => value;
  const decode = config.base64Encoded
    ? (value: string) => Buffer.from(value, "base64").toString("utf8")
    : (value: string) => value;
  const base = url.replace(/\/+$/, "");
  async function request(path: string, options: RequestInit, signal: AbortSignal) {
    try {
      const headers = new Headers(options.headers);
      if (config.authToken) headers.set("X-Auth-Token", config.authToken);
      const response = await fetch(`${base}${path}`, {
        ...options,
        headers,
        redirect: "error",
        signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      });
      if (!response.ok) throw new Error(`Judge0 returned HTTP ${response.status}`);
      return await response.json();
    } catch {
      signal.throwIfAborted();
      throw new AppError({ code: "UNAVAILABLE", message: "Judge0 request failed" });
    }
  }

  return {
    async runBatch(cases, signal) {
      if (cases.length === 0) return [];
      const submissions = cases.map((test) => ({
        language_id: judge0Languages[test.language],
        source_code: encode(test.code),
        stdin: encode(test.stdin),
        cpu_time_limit: 2,
        wall_time_limit: 5,
        memory_limit: test.language === "java" ? 256_000 : 128_000,
        enable_network: false,
        max_file_size: 128,
      }));
      const queued = tokensSchema.safeParse(
        await request(
          `/submissions/batch?base64_encoded=${config.base64Encoded}`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ submissions }),
          },
          signal,
        ),
      );
      if (
        !queued.success ||
        queued.data.length !== cases.length ||
        new Set(queued.data.map(({ token }) => token)).size !== cases.length
      ) {
        throw new AppError({ code: "UNAVAILABLE", message: "Judge0 returned an incomplete batch" });
      }
      const tokens = queued.data.map(({ token }) => token);
      const query = new URLSearchParams({
        tokens: tokens.join(","),
        base64_encoded: String(config.base64Encoded),
        fields: "token,status,stdout,time,memory",
      });
      let backoff = 100;
      while (!signal.aborted) {
        const result = resultsSchema.safeParse(
          await request(`/submissions/batch?${query}`, {}, signal),
        );
        if (!result.success) {
          throw new AppError({ code: "UNAVAILABLE", message: "Judge0 returned an invalid result" });
        }
        const results = new Map(
          result.data.submissions.map((submission) => [submission.token, submission]),
        );
        const statuses = new Map(
          [...results].map(([token, submission]) => [token, submission.status.id]),
        );
        if (statuses.size !== tokens.length || tokens.some((token) => !statuses.has(token))) {
          throw new AppError({ code: "UNAVAILABLE", message: "Judge0 returned mismatched tokens" });
        }
        if ([...statuses.values()].some((status) => status === 13 || status < 1 || status > 14)) {
          throw new AppError({
            code: "UNAVAILABLE",
            message: "Judge0 could not complete the batch",
          });
        }
        if (tokens.every((token) => statuses.get(token) !== 1 && statuses.get(token) !== 2)) {
          return tokens.map((token, index) => {
            const run = results.get(token);
            const testcase = cases[index];
            if (!run || !testcase) throw new Error("Judge returned an incomplete batch");
            const status = run.status.id;
            const seconds = run.time ? Number(run.time) : Number.NaN;
            const metrics = {
              runtimeMs:
                Number.isFinite(seconds) && seconds >= 0 ? Math.round(seconds * 1000) : undefined,
              memoryKb: run.memory ?? undefined,
            };
            if (status === 5) return { ...metrics, verdict: "TIME_LIMIT_EXCEEDED" };
            if (status === 6) return { ...metrics, verdict: "COMPILATION_ERROR" };
            if (status === 4) return { ...metrics, verdict: "WRONG_ANSWER" };
            if (status !== 3) return { ...metrics, verdict: "RUNTIME_ERROR" };
            const stdout = decode(run.stdout ?? "");
            if (testcase.expectedOutput === undefined) {
              return { ...metrics, verdict: "COMPLETED", stdout: stdout.slice(0, 4096) };
            }
            return {
              ...metrics,
              verdict:
                normalize(stdout) === normalize(testcase.expectedOutput)
                  ? "ACCEPTED"
                  : "WRONG_ANSWER",
            };
          });
        }
        await delay(backoff + Math.random() * 50, undefined, { signal });
        backoff = Math.min(backoff * 2, 1000);
      }
      signal.throwIfAborted();
      throw new Error("Judge0 polling stopped");
    },
  };
}
