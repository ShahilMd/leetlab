# LeetLab

Pattern-first DSA learning and practice. Recognize the pattern, apply it, keep the reasoning.

This repository is being rebuilt from the legacy Express/Vite implementation into a strict
TypeScript monorepo. Slice 0 laid the foundation; Slice 1 added the identity service, the public
gateway, and the first frontend auth screens (FE0). Product behavior still lives in `backend/`
for the remaining surfaces during the rebuild. Slice 2 adds the problem catalog and authoring API.

## Layout

```
apps/
  gateway/         Public HTTP edge (Fastify) -> gRPC to internal services
  web/             Next.js 15 App Router (FE0: session + auth screens)
services/
  identity/        Identity gRPC service (register, verify, login, refresh, reset)
  catalog/         Catalog gRPC service (public problem list and detail)
  practice/        Practice gRPC service (submission intake and history)
  execution/       Execution gRPC service (reference validation)
packages/
  auth/            JWT signing/verification, opaque tokens, CSRF + cookie policy
  config/          Zod-validated environment loading
  contracts/       Protobuf contracts, generated clients, NATS subjects
  errors/          Shared error taxonomy mapped to HTTP/gRPC
  observability/   Structured logging (pino) + telemetry bootstrap
  sdk/             Typed browser client generated from the gateway OpenAPI spec
infra/compose/     Local Postgres, Redis, NATS JetStream, MinIO (S3 stand-in)
tests/integration/ Real-transport tests (gRPC, NATS, full auth flow)
docs/              PRD and implementation plan
backend/           Legacy Express API (frozen, not part of the build)
frontend/          Legacy Vite app (frozen, not part of the build)
```

## Prerequisites

- Node.js >= 22 (24 recommended)
- pnpm 12
- Docker + Compose
- `protoc` (for contract generation)

## Quickstart

```bash
cp .env.example .env
pnpm install
pnpm proto:gen
pnpm infra:up          # Postgres, Redis, NATS, MinIO
pnpm dev               # gateway :8080, web :3000, identity :50051, catalog :50052
```

MinIO is pinned to the last public Bitnami-built image (`bitnamilegacy/minio`) because the
`minio/minio` repository was removed from Docker Hub. It exists **only as a local/CI S3 stand-in**;
production uses Cloudflare R2. Swap `S3_ENDPOINT`, `S3_REGION`, and credentials to move between them.

## Object storage

The application targets the S3 API, not a specific vendor:

| Environment | Backend | Notes |
|---|---|---|
| Local/CI | Pinned MinIO in Compose | Path-style addressing, dev credentials |
| Production | Cloudflare R2 | Free tier: 10 GB-month, 1M writes, 10M reads, free egress |

Blobs use immutable content-addressed keys (hash + size in Postgres), so the design does not depend on
bucket versioning. Buckets are private; hidden testcases and reference solutions are never publicly
readable. Add lifecycle rules to prune abandoned uploads before the free tier is exceeded.

Verify the gateway:

```bash
curl http://localhost:8080/health/live
curl http://localhost:8080/health/ready
curl -X POST http://localhost:8080/api/v1/health/ping \
  -H 'content-type: application/json' \
  -d '{"message":"hello"}'
```

## Auth (Slice 1)

The gateway owns `/api/v1` and proxies identity operations over gRPC. Sessions are cookie-based:

| Cookie | Flags | Purpose |
|---|---|---|
| `ll_at` | httpOnly, SameSite=Lax (Secure in prod) | 15-minute access JWT |
| `ll_rt` | httpOnly, SameSite=Lax (Secure in prod) | 30-day opaque refresh token, stored only as a SHA-256 hash |
| `ll_csrf` | readable by JS | CSRF double-submit token, required as `x-csrf-token` on every state-changing call |

- Refresh tokens rotate on every use; replaying a rotated token revokes the whole session family.
- Login/register/reset are rate limited per IP (5/min, 3/min, 3/min by default).
- `AUTH_EXPOSE_DEV_TOKENS=true` (local only) returns verification and reset tokens in the response
  so the UI can complete the flow without an email provider.

Frontend calls the gateway origin directly (`NEXT_PUBLIC_GATEWAY_URL`, default
`http://localhost:8080`) with `credentials: "include"`; the gateway allows
`GATEWAY_CORS_ORIGIN` (default `http://localhost:3000`) with credentials.

## Public problem catalog (Slice 2)

Export `CATALOG_DATABASE_URL` from your local configuration and run
`pnpm --filter @leetlab/catalog-service db:deploy` before starting the catalog. The
local Compose URL in `.env.example` uses the separate `catalog` schema in the
development database. A dedicated production catalog database can use the same schema.

- `GET /api/v1/problems` returns published problem summaries. It accepts `difficulty`,
  `source`, `tag`, `pattern`, `q`, `cursor`, and `limit`. Pass the previous response's
  `meta.cursor` with the same filters to fetch the next page.
- `GET /api/v1/problems/:id` returns a published problem's statement, examples,
  constraints, and language templates alongside its summary.

### Catalog authoring

Admin endpoints use the same access cookie and CSRF header as other gateway writes.
The catalog also verifies the administrator's signed access token over gRPC.

| Method and path under `/api/v1/admin/problems` | Operation |
|---|---|
| `POST /` | Create a draft |
| `GET /:id` | Read draft content, revision, and artifact counts |
| `GET /:id/versions` | Page through published version history |
| `PUT /:id` | Replace draft content |
| `POST /:id/testcases` | Replace testcase inputs and expected outputs |
| `PUT /:id/reference-solutions` | Replace reference solutions by language |
| `POST /:id/publish` | Validate and publish a version |
| `DELETE /:id` | Remove the draft and public listing while retaining version history |

For updates, send the latest `expectedRevision`. Refresh the draft after a `409`. Draft
edits stay private until publish succeeds. Publishing writes a version snapshot, public
projection, and change event in one Postgres transaction. Testcase and solution uploads
use SHA-256 object keys in the private S3 bucket. Keep the production R2 bucket private
and retain any blobs referenced by published versions.

The Slice 3 execution service implements `ReferenceValidationService`. For a configured
judge, set `EXECUTION_ENABLED=true` and
`CATALOG_VALIDATION_GRPC_URL`, and configure the same `EXECUTION_VALIDATION_SECRET`
(minimum 32 characters) on catalog and execution. Execution reads the private artifacts
using the configured S3 credentials and judges against the expected outputs stored there.
With reference validation unavailable, publishing a valid draft returns `503`.

Catalog writes advance a database-backed cache version in the same transaction as the public
change. Reads after a commit use that version even while JetStream delivery is pending.
JetStream also delivers change events to the Redis invalidation consumer. When Redis is
unavailable, reads fall back to Postgres. Public cache entries expire after 30 seconds.
Gateway readiness checks the catalog database when the catalog client is configured.
The catalog emits `catalog.event.publish` and `catalog.cache.invalidate` spans when
`OTEL_ENABLED=true` and an OTLP endpoint is configured.

## Submission intake (Slice 3)

Practice owns its database and migrations. Local Compose can use
`PRACTICE_DATABASE_URL` with the `practice` schema. Export the URL to apply
`pnpm --filter @leetlab/practice-service db:deploy`, then set `PRACTICE_GRPC_URL`
to enable the gateway routes.

| Endpoint | Behavior |
|---|---|
| `POST /api/v1/submissions` | Queues a submit and requires an `Idempotency-Key` header |
| `POST /api/v1/executions/run` | Queues a run with optional custom stdin and an optional idempotency key |
| `GET /api/v1/submissions/:id` | Returns the caller's submission status |
| `GET /api/v1/problems/:id/submissions` | Pages through the caller's history for that problem |
| `GET /api/v1/me/progress` | Returns the caller's number of solved problems |

Writes require authentication and CSRF. The intake caps each account at three queued
or running jobs, ten runs per minute, and five submits per minute. Practice stores
the source and custom stdin privately and publishes only the submission ID through its
transactional outbox. The worker claims jobs through authenticated Practice gRPC,
selects hidden cases for submits and public cases for sample runs, and writes
verdicts and solved progress back through Practice. Custom runs return their
bounded stdout. Hidden testcase contents, expected outputs, and stdout stay private.

The worker is enabled when `EXECUTION_ENABLED=true` and both
`EXECUTION_PRACTICE_GRPC_URL` and `EXECUTION_CATALOG_GRPC_URL` are set. Configure
the same `EXECUTION_VALIDATION_SECRET` on all three services. Turning execution
off leaves new jobs queued. After three failed judging deliveries, the worker
records `JUDGE_ERROR` and sends the submission ID to the JetStream dead-letter stream.

For a deployed CodeBox instance, set `JUDGE_PROVIDER=codebox`, `CODEBOX_URL`, and
`CODEBOX_AUTH_TOKEN` in the execution service. Use the CodeBox origin URL without
`/submissions`. The adapter uses the asynchronous batch API and sends the token in
`X-Auth-Token`. Use an HTTPS endpoint or an HTTP endpoint forwarded to loopback
over a secure tunnel. Run the live check with `CODEBOX_SMOKE_URL` set to that URL
and `CODEBOX_AUTH_TOKEN` in the test process environment.

The optional Judge0 CE profile pins version 1.13.1, binds the API to loopback,
and caps Judge0 workers at four. Run it on a dedicated Judge0-compatible Linux
host. The upstream isolate runtime for this release expects cgroup v1 and the
profile uses privileged containers.

```bash
docker compose -f infra/compose/docker-compose.execution.yml --profile judge up -d
JUDGE0_SMOKE_URL=http://127.0.0.1:2358 pnpm --filter @leetlab/execution-service test
```

## Pattern catalog (Slice 4)

Apply the catalog migration to enable the pattern library. Readers can browse
`GET /api/v1/patterns`, read `GET /api/v1/patterns/:slug`, and follow the curator's
practice order at `GET /api/v1/patterns/:slug/problems`. The library supports
category and difficulty filters and cursor pagination.

Admins create drafts at `POST /api/v1/admin/patterns`, preview at
`GET /api/v1/admin/patterns/:id/preview`, edit at `PUT /api/v1/admin/patterns/:id`,
and publish at `POST /api/v1/admin/patterns/:id/publish`. Edits and publishes
require the current `expectedRevision`. Publishing records the actor, saves a
version snapshot, and updates public reads and practice links together.

Run `pnpm --filter @leetlab/catalog-service db:seed-patterns` to create eight
starter drafts with recognition cues, examples, pitfalls, lessons, and Python
references. Curators can link published problems and then publish the drafts.
Rerunning the seed preserves curator edits.

For learning progress, apply the Practice migration as well. Signed-in readers can
record a view with `POST /api/v1/patterns/:slug/view` and read their state with
`GET /api/v1/patterns/:slug/progress`. An accepted linked submission within seven
days of a view completes one loop and marks the pattern mastered. Replays and
additional accepted submissions preserve the original completion timestamp.

## Contract generation

```bash
pnpm proto:gen      # protobuf -> packages/contracts/src/generated
pnpm openapi:gen    # gateway routes -> apps/gateway/openapi.json
pnpm sdk:gen        # openapi.json -> packages/sdk/src/generated.ts
```

CI regenerates all three and fails if the committed output drifts from the source of truth.

## Checks

```bash
pnpm lint
pnpm typecheck        # packages, apps, and tests/
pnpm test              # unit tests, no infrastructure required
pnpm test:integration  # requires Postgres + NATS from `pnpm infra:up`
pnpm build
# On an isolated, migrated catalog database with the core stack running:
# CATALOG_INTEGRATION_DATABASE_URL=... pnpm --filter @leetlab/catalog-service test:integration
pnpm verify            # lint + typecheck + test + build
```

## Rules that hold

- Internal service calls use **gRPC**, never HTTP/`fetch`.
- Asynchronous work uses **NATS JetStream**, never fire-and-forget queues.
- Every service validates its environment at boot and fails fast.
- Errors cross boundaries in one shared shape.
- No hidden testcase data or reference solutions ever reach a client.
- `backend/` and `frontend/` are tagged `legacy-v1` and receive no new work.
