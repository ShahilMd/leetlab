import { writeFileSync } from "node:fs";
import { buildApp } from "../src/app";
import type { GatewayConfig } from "../src/config";
import type { IdentityClient } from "../src/identity-client";

const unavailable = async (): Promise<never> => {
  throw new Error("Identity is not called while generating OpenAPI");
};

const identity: IdentityClient = {
  ping: unavailable,
  register: unavailable,
  verifyEmail: unavailable,
  login: unavailable,
  refresh: unavailable,
  logout: unavailable,
  getUser: unavailable,
  requestPasswordReset: unavailable,
  confirmPasswordReset: unavailable,
  close: () => undefined,
};

const config: GatewayConfig = {
  corsOrigin: "http://localhost:3000",
  rateLimitMax: 120,
  trustProxy: false,
  cookieSecure: false,
  ipHashSecret: "openapi-generation-secret-at-least-32-chars",
  accessTtlSeconds: 900,
  refreshTtlSeconds: 30 * 24 * 60 * 60,
  jwt: {
    secret: "openapi-generation-secret-at-least-32-chars",
    issuer: "leetlab",
    audience: "leetlab-web",
  },
};

const app = buildApp({
  patterns: {
    list: unavailable,
    detail: unavailable,
    linked: unavailable,
    create: unavailable,
    preview: unavailable,
    update: unavailable,
    publish: unavailable,
  },
  practice: {
    recordPatternView: unavailable,
    getPatternLearning: unavailable,
    progress: unavailable,
    create: unavailable,
    get: unavailable,
    history: unavailable,
  },
  identity,
  config,
  catalogAdmin: {
    listVersions: unavailable,
    get: unavailable,
    create: unavailable,
    update: unavailable,
    setTestcases: unavailable,
    setSolutions: unavailable,
    publish: unavailable,
    delete: unavailable,
  },
  catalog: { listProblems: unavailable, getProblem: unavailable },
});
await app.ready();

const document = app.swagger();
writeFileSync("openapi.json", `${JSON.stringify(document, null, 2)}\n`);
await app.close();

console.log("Wrote apps/gateway/openapi.json");
