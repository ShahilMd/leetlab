import { describe, expect, it } from "vitest";
import { createJudge0 } from "./adapters/judge0";

const url = process.env.JUDGE0_SMOKE_URL;

describe.runIf(Boolean(url))("private Judge0 CE language smoke", () => {
  it("runs all four supported languages and checks stdout", async () => {
    if (!url) throw new Error("JUDGE0_SMOKE_URL is required");
    const judge = createJudge0(url);
    const results = await judge.runBatch(
      [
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
      ],
      AbortSignal.timeout(20_000),
    );
    expect(results.map((result) => result.verdict)).toEqual([
      "ACCEPTED",
      "ACCEPTED",
      "ACCEPTED",
      "ACCEPTED",
    ]);
  }, 25_000);
});
