import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { credentials, Metadata, status } from "@grpc/grpc-js";
import {
  ReferenceValidationServiceClient,
  type ValidateReferenceSolutionsRequest,
} from "@leetlab/contracts";
import { createLogger } from "@leetlab/observability";
import { expect, it } from "vitest";
import { createReferenceValidator } from "../../catalog/src/reference-validator";
import { createJudge0 } from "./adapters/judge0";
import { bindServer, createExecutionServer } from "./server";
import { ExecutionService } from "./service";

const secret = "execution-integration-secret-for-test-only";
const logger = createLogger({ service: "execution-test", level: "silent" });

it("authenticates catalog requests and verifies judge output against private artifacts", async () => {
  const artifacts = new Map<string, string>();
  function put(value: string) {
    const hash = createHash("sha256").update(value).digest("hex");
    const ref = `catalog/sha256/${hash}`;
    artifacts.set(ref, value);
    return { ref, hash };
  }

  const input = put("fixture input");
  const expected = put("");
  const solution = put("print('unexpected')");
  const tokens = ["python", "javascript", "java", "cpp"].map(() => randomUUID());
  let submitted: unknown;
  let polls = 0;
  let stdout = "unexpected";
  const judge = createServer(async (request, reply) => {
    reply.setHeader("content-type", "application/json");
    if (request.method === "POST") {
      const body: Buffer[] = [];
      for await (const chunk of request) body.push(Buffer.from(chunk));
      submitted = JSON.parse(Buffer.concat(body).toString("utf8"));
      reply.end(JSON.stringify(tokens.map((token) => ({ token }))));
      return;
    }
    polls++;
    reply.end(
      JSON.stringify({
        submissions: [...tokens].reverse().map((token) => ({
          token,
          stdout: stdout ? Buffer.from(stdout).toString("base64") : null,
          status: { id: polls === 1 ? 2 : 3 },
        })),
      }),
    );
  });
  await new Promise<void>((resolve) => judge.listen(0, "127.0.0.1", resolve));
  const address = judge.address();
  if (!address || typeof address === "string") throw new Error("Missing Judge0 fixture address");
  const service = new ExecutionService(
    {
      async read(ref) {
        const artifact = artifacts.get(ref);
        if (artifact === undefined) throw new Error("Missing private fixture");
        return artifact;
      },
    },
    createJudge0(`http://127.0.0.1:${address.port}`),
  );
  const server = createExecutionServer(service, secret, logger);
  const port = await bindServer(server, "127.0.0.1:0");
  const client = new ReferenceValidationServiceClient(
    `127.0.0.1:${port}`,
    credentials.createInsecure(),
  );
  const catalog = createReferenceValidator(`127.0.0.1:${port}`, secret);
  const testcase = {
    ordinal: 0,
    inputRef: input.ref,
    inputHash: input.hash,
    expectedRef: expected.ref,
    expectedHash: expected.hash,
  };
  const request: ValidateReferenceSolutionsRequest = {
    problemId: randomUUID(),
    draftRevision: 2,
    testcases: [testcase],
    solutions: ["python", "javascript", "java", "cpp"].map((language) => ({
      language,
      codeRef: solution.ref,
    })),
  };

  function validate(payload: ValidateReferenceSolutionsRequest, token?: string) {
    const metadata = new Metadata();
    if (token) metadata.set("x-leetlab-execution-token", token);
    return new Promise((resolve, reject) =>
      client.validateReferenceSolutions(
        payload,
        metadata,
        { deadline: Date.now() + 4_000 },
        (error, result) => (error ? reject(error) : resolve(result?.passed)),
      ),
    );
  }

  try {
    await expect(validate(request)).rejects.toMatchObject({ code: status.UNAUTHENTICATED });
    await expect(
      validate({ ...request, testcases: [{ ...testcase, inputHash: expected.hash }] }, secret),
    ).rejects.toMatchObject({ code: status.INVALID_ARGUMENT });
    await expect(catalog.validate(request)).resolves.toBe(false);
    expect(polls).toBeGreaterThanOrEqual(2);
    expect(submitted).toMatchObject({
      submissions: [71, 63, 62, 54].map((language_id) => ({
        language_id,
        enable_network: false,
        stdin: Buffer.from("fixture input").toString("base64"),
      })),
    });
    stdout = "";
    await expect(catalog.validate(request)).resolves.toBe(true);
  } finally {
    client.close();
    catalog.close();
    server.forceShutdown();
    await new Promise<void>((resolve, reject) =>
      judge.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
