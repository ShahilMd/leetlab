import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { expect, it } from "vitest";
import { createCodeBox } from "./judge0";

it("authenticates both CodeBox requests and compares plain UTF-8 output locally", async () => {
  const token = randomUUID();
  const auth: (string | undefined)[] = [];
  const paths: (string | undefined)[] = [];
  let payload: unknown;
  const endpoint = createServer(async (request, reply) => {
    auth.push(request.headers["x-auth-token"] as string | undefined);
    paths.push(request.url);
    reply.setHeader("content-type", "application/json");
    if (request.method === "POST") {
      const bytes: Buffer[] = [];
      for await (const chunk of request) bytes.push(Buffer.from(chunk));
      payload = JSON.parse(Buffer.concat(bytes).toString("utf8"));
      reply.end(JSON.stringify([{ token }]));
      return;
    }
    reply.end(JSON.stringify({ submissions: [{ token, status: { id: 3 }, stdout: "é\n" }] }));
  });
  await new Promise<void>((resolve) => endpoint.listen(0, "127.0.0.1", resolve));
  try {
    const address = endpoint.address();
    if (!address || typeof address === "string") throw new Error("Missing HTTP address");
    const code = "print('é')";
    const judge = createCodeBox(`http://127.0.0.1:${address.port}`, "fixture-token");
    await expect(
      judge.runBatch(
        [{ language: "python", code, stdin: "é", expectedOutput: "é" }],
        AbortSignal.timeout(4000),
      ),
    ).resolves.toMatchObject([{ verdict: "ACCEPTED" }]);
    expect(auth).toEqual(["fixture-token", "fixture-token"]);
    expect(paths.every((path) => path?.includes("base64_encoded=false"))).toBe(true);
    expect(payload).toMatchObject({
      submissions: [{ source_code: code, stdin: "é", enable_network: false }],
    });
    expect(JSON.stringify(payload)).not.toContain("expected_output");
    expect(() => createCodeBox("http://example.com", "fixture-token")).toThrow("HTTPS");
  } finally {
    await new Promise<void>((resolve) => endpoint.close(() => resolve()));
  }
});
