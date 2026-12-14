import { describe, expect, it } from "vitest";
import { createCodeBox, createJudge0, type JudgeCase } from "./adapters/judge0";

const url = process.env.CODEBOX_SMOKE_URL ?? process.env.JUDGE0_SMOKE_URL;

describe.runIf(Boolean(url))("live judge language smoke", () => {
  it("runs all four supported languages and checks stdout", async () => {
    if (!url) throw new Error("CODEBOX_SMOKE_URL or JUDGE0_SMOKE_URL is required");
    const judge = process.env.CODEBOX_SMOKE_URL
      ? createCodeBox(url, process.env.CODEBOX_AUTH_TOKEN ?? "")
      : createJudge0(url);
    const smokeCases: JudgeCase[] = [
      { language: "python", code: "print(42)", stdin: "", expectedOutput: "42" },
      { language: "javascript", code: "console.log(42);", stdin: "", expectedOutput: "42" },
      {
        language: "java",
        code: "public class Main { public static void main(String[] args) { System.out.println(42); } }",
        stdin: "",
        expectedOutput: "42",
      },
      {
        language: "cpp",
        code: "#include <iostream>\nint main() { std::cout << 42; }",
        stdin: "",
        expectedOutput: "42",
      },
    ];
    const batch = Array.from(
      { length: 10 },
      (_, index) => smokeCases[index % smokeCases.length],
    ).filter((test): test is JudgeCase => test !== undefined);
    const started = performance.now();
    const results = await judge.runBatch(batch, AbortSignal.timeout(20_000));
    console.info(
      `Live judge ten-case batch completed in ${Math.round(performance.now() - started)} ms`,
    );
    expect(results.map((result) => result.verdict)).toEqual(Array(10).fill("ACCEPTED"));

    const timeout = await judge.runBatch(
      [{ language: "python", code: "import time\ntime.sleep(10)", stdin: "" }],
      AbortSignal.timeout(15_000),
    );
    expect(timeout.map((result) => result.verdict)).toEqual(["TIME_LIMIT_EXCEEDED"]);
  }, 40_000);
});
