# LeetLab — Architectural Blueprint & Implementation Plan

**Companion to:** [`docs/PRD.md`](./PRD.md)
**Status:** Approved. Slice 0 complete (foundation, CI, Compose, gRPC + NATS smoke tests). Slice 1 complete (identity service, gateway, TypeScript cutover, FE0 auth screens). Slice 2 catalog and authoring implemented and verified locally. Slice 3 provides the execution validator.
**Date:** 2026-12-13
**Scope:** Backend/platform plus a **frontend rewrite** (Next.js 15), delivered **backend-first**: a minimal UI (auth + workspace) ships with the backend MVP, and the full learning UI follows in Phase 2.
**Planning guardrail:** This document is a blueprint. No production source code is modified by it.
**Confirmed decisions:** fresh start (no legacy data migration), frontend rewrite in Next.js 15, **backend-first delivery**, languages Python/JS/Java/C++, <10k MAU, Docker Compose on one VM, gRPC + NATS, self-hosted Judge0.

---

## 1. Conceptual Masterclass: Philosophy, First Principles & Landscape

### 1.1 The core problem

The legacy backend is a **CRUD monolith that treats code execution as a request-scoped side effect**. It works on a laptop with one user. It fails on three axes the moment the product is real:

1. **Trust axis** — the server delegates judging authority to the client. Any user can forge an "Accepted".
2. **Time axis** — judging takes seconds but runs inside an HTTP request with an unbounded `while(true)` loop. One slow submission pins a connection; a burst pins the event loop.
3. **Shape axis** — the domain has users, problems, and submissions, but **not** patterns, sheets, imports, or executions as first-class entities. The differentiator has nowhere to live.

So this is not "add TypeScript." It is **re-drawing the boundaries around time, trust, and ownership**.

### 1.2 First principles we are designing to

| Principle | Consequence in this plan |
|---|---|
| **Server is the authority on correctness.** | Hidden testcases never leave the server. A submission is judged only against server-stored expectations. |
| **Slow work does not belong in a request.** | Execution, scraping, and email are queue-backed. HTTP returns `202` fast and a status handle. |
| **Every network boundary is a typed contract.** | Protobuf for sync calls, versioned events for async work. No untyped JSON between services. |
| **Data has exactly one owner.** | Each service owns its database/schema. No service reads another's tables. Cross-service reads go through gRPC. |
| **Failures are normal, not exceptional.** | Timeouts, retries with jitter, idempotency keys, dead-letter queues, and graceful degradation (link-only imports). |
| **Polyglot only where it pays.** | TypeScript everywhere except ingestion, where Python's scraping ecosystem is materially better. |
| **Optimize the measured path, not the imagined one.** | Performance budgets and load tests are part of "done", not a later phase. |

### 1.3 Comparative precedents (and the dignity of past solutions)

- **Judge0 / isolate** — the industry already solved untrusted code isolation. We do not out-innovate it in MVP; we wrap it behind our own execution service so it can be replaced by Firecracker/gVisor later. This is the **Adapter pattern** guarding a volatile dependency.
- **GitHub's "job queue + runner" model** — work is accepted, queued, leased by a runner, and reported back asynchronously. We copy the shape: `submission → execution job → verdict event`.
- **PostgreSQL's "expand/contract" migrations** — schema changes are additive first, destructive later. This is how we keep rollback under 60 seconds.
- **NATS JetStream** — durable streams with at-least-once delivery and work-queue semantics. We rely on **idempotent consumers** rather than distributed transactions.
- **Strangler Fig** — the legacy Express app is frozen, not incrementally patched. New traffic moves to the new gateway slice by slice; the old app is archived when the last route is cut over.

### 1.4 Harmonic efficiency

The design intentionally spends complexity in **two** places only:

1. **Execution isolation** (security + burst absorption) — because it is the highest-risk runtime surface.
2. **Ingestion isolation** (Python, brittle external sites) — because scrapers break constantly and must never take down practice.

Everything else stays conventional: Fastify, Postgres, Prisma, Redis. We refuse premature abstractions (no service mesh, no Kafka, no event sourcing, no CQRS in MVP).

---

## 2. Surgical Critique & Red Teaming

### 2.1 Fragile assumptions

| Assumption | Why it can fail | Mitigation |
|---|---|---|
| "One VM can host Judge0 + all services." | Judge0 workers are CPU/RAM-hungry; a burst can starve the gateway. | Compose **profiles**; cgroup limits per service; dedicated Judge0 worker count; queue backpressure returns `503` with `Retry-After` instead of collapsing. |
| "Scrapers will keep working." | DOM changes, GraphQL schema changes, anti-bot challenges. | Adapter per source, fixture tests, circuit breaker, cache, **link-only fallback**; never block import on a single source. |
| "gRPC + NATS is worth it at <10k MAU." | Operationally heavier than a monolith for a solo dev. | Boundaries are packages first; **consolidation escape hatch** (§3.8) lets identity/catalog/practice co-deploy without changing contracts. |
| "Docker Compose is enough." | No autoscaling, single point of failure, manual restarts. | Healthchecks + restart policies, pinned images, documented K8s migration path, backups and restore drills. |
| "JWT in cookies is safe." | CSRF, XSS token theft, cookie scope mistakes. | `__Host-` cookies, `HttpOnly`, `Secure`, `SameSite=Lax`, CSRF double-submit + Origin check, short access TTL, rotating refresh with reuse detection. |
| "The frontend can be switched later." | Contract drift causes silent breakage. | Gateway owns `/api/v1`; publish OpenAPI; frontend workstream starts at Slice 1 with a typed SDK generated from the contract. |

### 2.2 Regression blast radius

- **Auth cutover** affects every authenticated route. Because both backend and frontend are rewritten with a fresh database, there is no dual-run compatibility layer; the blast radius is limited to the new stack. Mitigation: contract-first OpenAPI, authz matrix tests, and a versioned image rollback.
- **Problem payload sanitization** changes response shape. Mitigation: versioned endpoint (`/api/v1`), OpenAPI diff, generated SDK, frontend integration test.
- **Submission model change** replaces the legacy synchronous response. Mitigation: `POST /submissions` returns `202`; add `GET /submissions/:id`; no synchronous user path.
- **Dashboard/Tracing middleware** can add latency or leak headers. Mitigation: sampling, header redaction, p95 budget check in load test.

### 2.3 Anti-scope-creep filter (forbidden in MVP)

- No Kafka, service mesh, Kubernetes, or multi-region.
- No event sourcing or CQRS.
- No GraphQL public API.
- No AI hints, editorials generation, or LLM judging.
- No contest/leaderboard/social features.
- No custom sandbox (Firecracker/gVisor) — Judge0 only.
- No micro-frontend rewrite in this plan.
- No "generic plugin system" or premature multi-tenant abstractions.
- No rewriting the frontend's design system.

### 2.4 Security & operational boundaries

- **Only the gateway is public.** Every other container publishes no host ports.
- **Execution network is isolated** from data services except through the execution service.
- **Admin actions** require `ADMIN` at gateway *and* at the owning service (defense in depth).
- **Scraper allowlist**: only `leetcode.com`, `geeksforgeeks.org`, `hackerrank.com`; block private IPs, redirects to non-allowlisted hosts, and non-HTTP schemes (SSRF).
- **Human gate**: publishing pattern/lesson content and changing hidden testcases requires an explicit admin action (audit-logged).
- **Resource ceilings**: max code 64 KB, max custom stdin 64 KB, max sheet 2,000 rows, max upload 10 MB, max response 1 MB.
- **Kill switch**: `EXECUTION_ENABLED=false` pauses the queue without failing reads; submissions stay `QUEUED`.

### 2.5 Scope reality check: solo dev + frontend rewrite

The confirmed answers (**solo, full-time, 3–6 months, frontend rewrite**) do not fit the full plan in one pass. Honest numbers:

| Workstream | Estimate |
|---|---|
| Backend Slices 0–7 (all services, tests, hardening) | ~17.5 weeks + 20% buffer ≈ 21 weeks |
| Minimal UI Phase 1 (auth + workspace) | ~4 weeks |
| Full learning UI Phase 2 (patterns, sheets, progress, polish) | ~6.5 weeks |
| **If everything is forced into one release (solo)** | **~31–32 weeks ≈ 7–8 months** |

**Selected resolution: backend-first, UI later.** This is now the committed delivery order:

| Phase | Scope | Timeline | Exit |
|---|---|---|---|
| **Phase 1 — Backend MVP** | Backend Slices 0–6 + minimal UI (auth + workspace). No pattern/sheet UI yet. | ~15.5 weeks + 20% ≈ **18.5 weeks (~4.5 months)** | Full auth → run → submit → verdict loop works with real users; ingestion is API-testable. |
| **Phase 2 — Learning UI** | Next.js pattern library/detail, sheets UI, progress-lite, polish, a11y. | ~6.5 weeks + buffer ≈ **8 weeks** | Pattern moat is visible; ready for closed beta/GA. |
| **Phase 3 — Scale** | Slice 7 load rehearsal, optional K8s. | 1.5–3 weeks | Budgets met; infra decision made. |

**Why this is the right call:** the highest-risk, highest-value work is server-authoritative execution and ingestion. Shipping those first with a thin UI proves the product's trust story before investing in the learning UI. It also means the admin CMS UI can stay API/CLI-only until real content operations demand it.

**Trade-off:** the first public state is a *practice* product, not the full pattern-learning differentiator. Marketing/GA must wait for Phase 2. Do not invite pattern-seeking users before the pattern UI exists.

**Still deferred (recorded, not forgotten):** admin CMS UI, SSE (polling first), password reset if it threatens Phase 1, scheduled scraper refresh, OAuth, leaderboards, AI hints.

---

## 3. Implementation Plan Blueprint

### 3.1 Target topology

```mermaid
flowchart LR
    WEB[Web App] -->|HTTPS REST + cookies| GW[edge-gateway<br/>Fastify / TS]
    GW -->|gRPC| ID[identity-service]
    GW -->|gRPC| CAT[catalog-service]
    GW -->|gRPC| PRAC[practice-service]
    GW -->|gRPC| EXE[execution-service]

    PRAC -->|gRPC| CAT
    PRAC -->|publish/consume| BUS[(NATS JetStream)]
    EXE -->|consume execution jobs| BUS
    EXE -->|publish verdicts| BUS
    EXE -->|REST adapter| J0[Judge0 cluster]
    EXE -->|read testcase blobs| OBJ[(S3 API / R2)]

    ING[ingestion-service<br/>Python] -->|consume import jobs| BUS
    ING -->|gRPC| CAT
    ING -->|write artifacts| OBJ
    ING -->|allowlisted fetch| SRC[LeetCode / GFG / HackerRank]

    NOTIF[notification-service<br/>worker] -->|consume| BUS
    NOTIF -->|REST adapter| MAIL[Resend]

    ID --> PG[(PostgreSQL)]
    CAT --> PG
    PRAC --> PG
    EXE --> PG
    GW -.->|rate limit / cache| REDIS[(Redis)]
    ID -.-> REDIS
    PRAC -.-> REDIS
    EXE -.-> REDIS
```

### 3.2 Service responsibilities and ownership

| Deployable | Language | Responsibility | Owns | Publishes / consumes |
|---|---|---|---|---|
| `edge-gateway` | TS / Fastify | Public API, auth edge validation, rate limiting, CSRF, OpenAPI, response shaping, SSE status stream | No DB (Redis for limits/cache) | — |
| `identity-service` | TS | Users, credentials, sessions, email verification, password reset, RBAC | `identity` DB | `identity.user.registered`, `identity.user.verified`, `identity.password.reset_requested` |
| `catalog-service` | TS | Patterns, cues, lessons, problems, code templates, testcase metadata, reference solutions, admin CMS, search | `catalog` DB + object storage | `catalog.problem.published`, `catalog.problem.updated`, `catalog.pattern.published` |
| `practice-service` | TS | Sheets, sheet items, import orchestration, submissions, verdicts, progress/stats | `practice` DB | `practice.import.requested`, `practice.submission.created`, `practice.submission.completed` |
| `execution-service` | TS | Execution jobs, Judge0 orchestration, quotas, verdict computation, retries/DLQ | `execution` DB | consumes `execution.requested`; publishes `execution.completed` / `execution.failed` |
| `ingestion-service` | **Python** | Sheet parsing (CSV/XLSX/Google Sheets), scraping, normalization, dedupe | No DB (object storage + catalog via gRPC) | consumes `ingestion.requested`; publishes `ingestion.item.resolved` / `ingestion.item.failed` |
| `notification-service` | TS | Transactional email | No DB (or tiny `notification` DB for delivery log) | consumes `notification.email.requested` |

**Shared packages** (no runtime service of their own):
`contracts` (protobuf + generated stubs + event schemas), `config` (Zod env), `observability` (OTel, pino), `errors` (typed taxonomy), `auth` (JWT/cookie helpers), `db` (per-service Prisma exports), `testing` (fixtures, fake Judge0, Testcontainers helpers).

### 3.3 Repository layout (monorepo)

```text
leetlab/
├── apps/
│   ├── gateway/                  # Fastify public API + BFF
│   └── web/                      # Next.js 15 rewrite (App Router + TS)
├── services/
│   ├── identity/                 # TS, own Prisma schema
│   ├── catalog/                  # TS, own Prisma schema
│   ├── practice/                 # TS, own Prisma schema
│   ├── execution/                # TS, own Prisma schema
│   ├── notification/             # TS worker
│   └── ingestion/                # Python 3.12, uv, Playwright, grpcio, nats-py
├── packages/
│   ├── contracts/                # /proto, /events, generated TS + Python
│   ├── config/
│   ├── observability/
│   ├── errors/
│   ├── auth/
│   ├── db/
│   └── testing/
├── infra/
│   ├── compose/
│   │   ├── docker-compose.core.yml
│   │   ├── docker-compose.execution.yml
│   │   ├── docker-compose.ingestion.yml
│   │   └── docker-compose.observability.yml
│   ├── otel/
│   ├── grafana/
│   └── scripts/                  # backup, restore, migrate, seed
├── docs/
│   ├── PRD.md
│   ├── IMPLEMENTATION_PLAN.md
│   └── adr/
├── backend/                      # [LEGACY] frozen, archived after cutover
├── frontend/                     # [LEGACY] frozen; replaced by apps/web
├── turbo.json
├── pnpm-workspace.yaml
└── package.json
```

### 3.4 Technology decisions

| Concern | Choice | Rationale |
|---|---|---|
| Runtime | Node 22 LTS | Native `fetch`, stable perf, long support. |
| HTTP framework | Fastify 5 | Faster than Express, first-class schema validation, plugin ecosystem, OpenAPI. |
| Validation | Zod + `fastify-type-provider-zod` | Types and runtime validation from one schema. |
| ORM | Prisma 6/7, one client per service | Team familiarity; schema-per-service ownership. Generated client is **never committed**. |
| RPC | `nice-grpc` + `ts-proto` | Ergonomic TS gRPC, deadlines, interceptors; generated types from `.proto`. |
| Async | `nats` JS client, JetStream | Durable work queues, at-least-once, simple ops. |
| Cache/limits | Redis 7 (ioredis) | Token buckets, idempotency keys, hot reads. |
| Object storage | **Cloudflare R2** production (S3 API); pinned MinIO for local/CI | Sheets, testcase blobs, reference solutions, scraper snapshots. Free tier covers the expected MVP volume; zero egress. |
| Execution | Judge0 CE 1.13 | Proven isolation; wrapped behind our adapter. |
| Python | 3.12 + `uv` + FastAPI (health only) + `grpcio` + `nats-py` + Playwright + httpx + pydantic + pytest | Best-in-class scraping ecosystem. |
| Frontend | Next.js 15 (App Router) + TS + TanStack Query + Zustand + Tailwind v4 + shadcn/ui + Monaco | SSR/SSG for SEO on pattern pages; client component for the editor. |
| Frontend SDK | Generated from gateway OpenAPI (`openapi-typescript` + `openapi-fetch`) | No hand-written API types; contract drift fails CI. |
| Logging | pino | JSON, fast, redaction. |
| Tracing/metrics | OpenTelemetry SDK + Collector + Prometheus + Grafana + Loki | Vendor-neutral, standard. |
| Errors | Sentry (optional) | Stack traces with release tagging. |
| Testing | Vitest, Testcontainers, k6, pytest, Playwright (frontend E2E) | Right tool per layer. |
| Lint/format | Biome | One fast tool, TS-aware. |
| Reverse proxy/TLS | Caddy | Automatic HTTPS, simple config. |

### 3.5 Inter-service contracts (gRPC)

```text
packages/contracts/proto/
├── common/v1/common.proto          # Page, Money?, Error, TraceContext, IdempotencyKey
├── identity/v1/identity.proto
├── catalog/v1/catalog.proto
├── practice/v1/practice.proto
├── execution/v1/execution.proto
└── ingestion/v1/ingestion.proto
```

| Service | Method | Called by | Notes |
|---|---|---|---|
| Identity | `VerifySession(accessToken)` | gateway | Only on cache miss; gateway verifies JWT locally otherwise. |
| Identity | `GetUser(id)` / `BatchGetUsers(ids)` | gateway, practice | Minimal public fields. |
| Catalog | `ListPatterns`, `GetPattern(slug)` | gateway | Cached in Redis. |
| Catalog | `ListProblems`, `GetProblemPublic(id)` | gateway | **Sanitized** projection. |
| Catalog | `GetProblemForExecution(id)` | execution | **Internal only**: testcase blob refs + limits. Never exposed. |
| Catalog | `UpsertProblemFromImport(draft)` | ingestion | Idempotent on `(source, sourceProblemId)`. |
| Catalog | `ValidateReferenceSolution(problemId, language, code)` | admin flow | Runs against hidden tests via execution service. |
| Practice | `CreateSubmission(...)` | gateway | Persists `PENDING`, enqueues execution. |
| Practice | `GetSubmission(id, userId)` | gateway | Authz checked. |
| Practice | `CreateImportJob(sheetId, ...)` | gateway | Returns job id. |
| Practice | `GetImportJob(id)` | gateway | Progress + per-item outcomes. |
| Execution | `GetExecution(id)` | gateway (internal admin) | Status/verdict. |
| Execution | `RunCustom(...)` | gateway | Bounded by deadline; optional sync path for `RUN`. |
| Ingestion | `ParseSheetPreview(uploadRef)` | practice | Preview before commit. |
| Ingestion | `GetImportStatus(jobId)` | practice | Fallback if events lag. |

**Rules**
- Every call has a **deadline** (default 300 ms; writes 2 s; scraping 30 s).
- Every mutating call accepts an **idempotency key**.
- Errors use a shared taxonomy (`INVALID_ARGUMENT`, `NOT_FOUND`, `PERMISSION_DENIED`, `RESOURCE_EXHAUSTED`, `DEADLINE_EXCEEDED`, `UNAVAILABLE`, `INTERNAL`).
- `buf lint` + `buf breaking` run in CI; no field renumbering.

### 3.6 Event catalog (NATS JetStream)

Subject convention: `leetlab.<domain>.<event>.v1`

| Subject | Producer | Consumer(s) | Payload (essentials) |
|---|---|---|---|
| `leetlab.identity.user.registered.v1` | identity | notification | `userId`, `email`, `name` |
| `leetlab.identity.user.verified.v1` | identity | notification | `userId` |
| `leetlab.identity.password.reset_requested.v1` | identity | notification | `userId`, `email`, `resetTokenHash` |
| `leetlab.catalog.problem.published.v1` | catalog | practice (cache), search index | `problemId`, `patterns`, `version` |
| `leetlab.catalog.problem.updated.v1` | catalog | gateway/catalog cache invalidation | `problemId`, `version` |
| `leetlab.practice.import.requested.v1` | practice | ingestion | `importJobId`, `sheetId`, `items[]` |
| `leetlab.practice.import.completed.v1` | practice | notification | `importJobId`, `userId`, `summary` |
| `leetlab.ingestion.item.resolved.v1` | ingestion | practice | `importJobId`, `itemId`, `problemDraft` |
| `leetlab.ingestion.item.failed.v1` | ingestion | practice | `importJobId`, `itemId`, `reason`, `sourceUrl` |
| `leetlab.execution.requested.v1` | practice | execution | `executionId`, `submissionId`, `problemId`, `language`, `codeRef`, `kind` |
| `leetlab.execution.completed.v1` | execution | practice | `executionId`, `verdict`, `results[]`, `runtimeMs`, `memoryKb` |
| `leetlab.execution.failed.v1` | execution | practice, alerting | `executionId`, `reason`, `retryable` |
| `leetlab.notification.email.requested.v1` | any | notification | `template`, `to`, `vars` |

**Streams:** `EXECUTION`, `INGESTION`, `NOTIFICATIONS`, `LIFECYCLE`.
**Consumer policy:** durable, explicit ack, `max_deliver=5`, `ack_wait=60s`, exponential backoff; after max deliveries → `<subject>.dlq`.
**Exactly-once illusion:** consumers are idempotent on event id; DB writes use `ON CONFLICT` / unique keys.

### 3.7 Data model (new canonical schemas)

> Databases: `identity`, `catalog`, `practice`, `execution` on one Postgres 16 server for MVP (separate DBs, separate credentials). Judge0 keeps its own DB. Split servers later without changing contracts.

#### identity
- `User(id, email CITEXT UNIQUE, name, passwordHash, role, isVerified, createdAt, updatedAt)`
- `Session(id, userId, refreshTokenHash, familyId, userAgent, ipHash, expiresAt, revokedAt, lastUsedAt)`
- `VerificationToken(id, userId, tokenHash, expiresAt, usedAt)`
- `PasswordResetToken(id, userId, tokenHash, expiresAt, usedAt)`
- `AuditLog(id, actorId, action, targetType, targetId, metadata JSONB, createdAt)`

#### catalog
- `Pattern(id, slug UNIQUE, title, category, difficulty, prerequisiteIds[], definition, order, status, version)`
- `PatternCue(id, patternId, kind ENUM(recognition|anti_signal|pitfall), text, example, order)`
- `PatternLesson(id, patternId, slug, title, markdownRef, order, version)`
- `PatternProblem(patternId, problemId, order, isCore)` — join table
- `Problem(id, slug UNIQUE, source ENUM(LEETCODE|GFG|HACKERHANG|ORIGINAL), sourceProblemId, sourceUrl, title, statementRef, constraints, difficulty, tags[], status, version, lastScrapedAt, checksum)`
  - `UNIQUE(source, sourceProblemId)`; no global title uniqueness.
- `ProblemExample(id, problemId, ordinal, input, output, explanation)`
- `ProblemTemplate(id, problemId, language, code)`
- `TestCase(id, problemId, ordinal, visibility ENUM(PUBLIC|HIDDEN), inputRef, expectedRef, inputHash, expectedHash, sizeBytes, weight)`
- `ReferenceSolution(id, problemId, language, codeRef, validatedAt, validatedBy)`
- `ProblemPattern(problemId, patternId)` (if not via join above)

#### practice
- `Sheet(id, userId, name, description, visibility, createdAt, updatedAt)`
- `SheetItem(id, sheetId, problemId NULL, sourceUrl, rawTitle, rawDifficulty, rawTags, status ENUM(PENDING|IMPORTED|LINK_ONLY|DUPLICATE|FAILED), failureReason, order)`
  - `UNIQUE(sheetId, sourceUrl)` for idempotent re-import.
- `ImportJob(id, sheetId, userId, status ENUM(QUEUED|PARSING|IMPORTING|COMPLETED|PARTIAL|FAILED), totalItems, imported, linkedOnly, failed, progressPct, error, createdAt, finishedAt)`
- `Submission(id, userId, problemId, language, kind ENUM(RUN|SUBMIT), codeRef, codeHash, status ENUM(QUEUED|RUNNING|DONE|FAILED), verdict ENUM(...), runtimeMs, memoryKb, executionId, idempotencyKey, createdAt, finishedAt)`
  - `UNIQUE(userId, idempotencyKey)`
- `SubmissionResult(id, submissionId, ordinal, passed, status, runtimeMs, memoryKb, stdoutRef, stderrRef, expectedRef)`
- `UserProgress(userId, patternId NULL, problemId NULL, status ENUM(NOT_STARTED|IN_PROGRESS|SOLVED|MASTERED), attempts, firstSolvedAt, lastAttemptAt)`
- `UserStats(userId, totalSolved, easySolved, mediumSolved, hardSolved, patternLoopsCompleted, updatedAt)`
  - Denormalized counters updated transactionally; rebuildable from events.

#### execution
- `ExecutionJob(id, submissionId, userId, problemId, kind, language, codeRef, status ENUM(QUEUED|LEASED|RUNNING|DONE|FAILED|DEAD), attempts, leaseUntil, judgeBatchTokens JSONB, verdict, runtimeMs, memoryKb, createdAt, startedAt, finishedAt)`
- `ExecutionAttempt(id, executionId, attemptNo, judgeToken, status, error, startedAt, finishedAt)`
- `ExecutionQuota(userId, windowStart, runsUsed, submitsUsed)` (or Redis-only counters; DB for audit)

**Storage split**
- Small inline data (statements as markdown refs, examples) → Postgres.
- Hidden testcase blobs, reference solutions, uploaded sheets, scraper snapshots → object storage with **content hash + size** in DB.
- Public sample testcases may be inlined (already sanitized) for cheap reads.

### 3.8 API surface (public, gateway)

All under `/api/v1`. OpenAPI 3.1 generated and committed.

```text
POST   /auth/register
GET    /auth/verify-email/:token
POST   /auth/login
POST   /auth/refresh
POST   /auth/logout
GET    /auth/me
POST   /auth/password-reset/request
POST   /auth/password-reset/confirm

GET    /patterns?category=&difficulty=&cursor=&limit=
GET    /patterns/:slug
GET    /patterns/:slug/problems?cursor=

GET    /problems?difficulty=&tag=&pattern=&source=&q=&cursor=&limit=
GET    /problems/:id                 # sanitized
GET    /problems/:id/submissions?cursor=

POST   /executions/run               # sample/custom; 202 or bounded 200
POST   /submissions                  # Idempotency-Key required; 202
GET    /submissions/:id
GET    /submissions/:id/events       # SSE (P1)

GET    /sheets
POST   /sheets
PATCH  /sheets/:id
DELETE /sheets/:id
POST   /sheets/:id/import/preview    # multipart CSV/XLSX or Google Sheets URL
POST   /sheets/:id/import            # commit job; 202
GET    /sheets/:id/import/:jobId
GET    /sheets/:id/items?cursor=
POST   /sheets/:id/items/:itemId/retry

GET    /me/progress
GET    /me/stats

# admin (ADMIN only)
POST   /admin/problems
PUT    /admin/problems/:id
POST   /admin/problems/:id/testcases
POST   /admin/problems/:id/publish
POST   /admin/patterns
PUT    /admin/patterns/:id
POST   /admin/patterns/:id/publish
```

**Response envelope**
```json
{ "data": {}, "meta": { "requestId": "...", "cursor": "..." }, "error": null }
```
Errors: `{ "error": { "code": "RESOURCE_EXHAUSTED", "message": "...", "details": {...}, "requestId": "..." } }`.

### 3.9 Enforcement: "no HTTP between services"

- `dependency-cruiser` rule: files under `services/**` and `packages/**` **cannot** import `axios`, `undici`, `node-fetch`, `got`, or call global `fetch`.
- HTTP is allowed only inside allowlisted adapters:
  - `services/execution/src/adapters/judge0.ts`
  - `services/notification/src/adapters/resend.ts`
  - `services/ingestion/src/adapters/{leetcode,gfg,hackerrank}.py`
  - `services/practice/src/adapters/google-sheets.ts`
- CI fails on violation. Code review checklist mirrors the rule.

### 3.10 Performance budgets (measured in Slice 7)

| Path | Budget |
|---|---|
| Gateway overhead (excl. downstream) | p95 < 10 ms |
| Cached pattern/problem read | p95 < 50 ms |
| Uncached catalog read | p95 < 150 ms |
| Internal gRPC (localhost) | p95 < 20 ms |
| `POST /submissions` enqueue | p95 < 150 ms |
| Queue → verdict, 10 tests | p95 < 8 s |
| Import of 100-item sheet | p95 < 3 min |
| 5xx rate | < 0.5% |
| Judge0 utilization | < 75% sustained |

**Techniques:** Redis versioned cache + event-driven invalidation; keyset pagination; `select` projections (never `include: true` blindly); PgBouncer when service count grows; Postgres `statement_timeout=5s`; bounded worker concurrency; NATS backpressure; response compression; ETag on public reads.

### 3.11 Observability contract

- **Traces:** W3C `traceparent` propagated through gRPC metadata and NATS headers. One trace spans `gateway → practice gRPC → NATS publish → execution consume → Judge0`.
- **Metrics (RED + domain):** request rate/errors/duration per route; gRPC status codes; queue depth & age; DLQ depth; Judge0 queue time; verdict latency; import success/failure by source; DB pool saturation.
- **Logs:** pino JSON; `requestId`, `traceId`, `userId` (hashed where needed); redact `cookie`, `authorization`, `set-cookie`; never log full source code (log `codeHash` + length).
- **Health:** `/health/live` (process) and `/health/ready` (DB/bus/object store/Judge0 dependency depending on service).
- **Alerts:** 5xx > 2% for 5 min; queue age > 60 s; DLQ > 0; DB connections > 80%; disk > 80%; Judge0 unavailable > 2 min.
- **Dashboards:** API, Execution, Ingestion, Infra.

### 3.12 Configuration & secrets

- Every service validates env with Zod at boot; **fail fast** on missing config.
- `.env.example` committed; real `.env` never committed.
- Docker secrets for DB passwords, JWT keys, Resend key, S3 keys.
- Separate credentials per service; least privilege.
- JWT: asymmetric (EdDSA) preferred so gateway can verify without shared secrets; fallback HS256 with a strong secret for MVP.

### 3.13 Migration strategy from legacy (fresh start)

**Confirmed: no legacy data migration.** This removes the riskiest cutover work and simplifies Slice 1.

1. **Tag and freeze** `backend/` and `frontend/` as `legacy-v1`. No new features there.
2. **Build new services and `apps/web`** against the new contract.
3. **Seed, don't migrate.** Patterns, problems, templates, and testcases are loaded via seed scripts / admin API. No user data is carried over.
4. **Cutover** in one window: point the new web app at the gateway, run smoke tests, monitor for 24h. There is no dual-write and no compatibility window.
5. **Archive** `backend/` and `frontend/` after the new stack is stable (keep tags, remove directories).

**Only carry-over artifact:** the existing `.env` values / accounts for third-party services (Judge0 URL, Resend key), re-entered into the new secret store. No database rows.

### 3.14 File Mutation Manifest

> Planned from the **target** state. The legacy tree is frozen; these changes happen during slices, not during planning.

#### `[NEW]` — platform
- `pnpm-workspace.yaml`, `turbo.json`, root `package.json`, `tsconfig.base.json`, `biome.json` — monorepo + strict TS + formatting.
- `.github/workflows/ci.yml` — lint, typecheck, test, proto lint/breaking, image build.
- `infra/compose/docker-compose.{core,execution,ingestion,observability}.yml` — runtime topology with profiles.
- `infra/scripts/{backup,restore,migrate,seed}.sh` — operational runbooks as code.
- `docs/adr/0001..0011-*.md` — decisions below.

#### `[NEW]` — shared packages
- `packages/contracts/{proto,events,src}` — protobuf, generated TS/Python stubs, event schemas.
- `packages/config` — Zod env validation per service.
- `packages/observability` — OTel init, pino logger, metrics helpers.
- `packages/errors` — error taxonomy + gRPC/Fastify mappers.
- `packages/auth` — JWT sign/verify, cookie helpers, CSRF.
- `packages/db` — per-service Prisma client factories.
- `packages/testing` — fake Judge0, fixture loader, Testcontainers helpers.

#### `[NEW]` — gateway
- `apps/gateway/src/server.ts`, `plugins/{auth,rate-limit,csrf,errors,tracing}.ts`, `routes/*.ts`, `openapi/*.ts`.

#### `[NEW]` — web (frontend rewrite)
- `apps/web/` — Next.js 15 App Router, TypeScript, Tailwind v4 + shadcn/ui.
- `apps/web/src/app/(auth)/*` — login, register, verify, reset.
- `apps/web/src/app/(learn)/patterns/*` — library + pattern detail (SSR/SSG).
- `apps/web/src/app/(practice)/problems/[id]/*` — workspace + Monaco + results.
- `apps/web/src/app/(practice)/sheets/*` — upload, mapping, import progress.
- `apps/web/src/lib/api/` — generated OpenAPI SDK + TanStack Query hooks.
- `apps/web/src/components/editor/*` — language switch, run/submit, status polling/SSE.

#### `[NEW]` — services
- `services/identity/{src,prisma}`, `services/catalog/{src,prisma}`, `services/practice/{src,prisma}`, `services/execution/{src,prisma}`, `services/notification/src`.
- `services/ingestion/{pyproject.toml,src/{main,consumers,parsers,scrapers,grpc},tests/fixtures}`.

#### `[NEW]` — tests/load
- `tests/contract`, `tests/integration`, `tests/e2e`, `tests/load/k6/*.js`.

#### `[MODIFY]` — existing
- `.gitignore` — ignore generated Prisma clients, `.env`, coverage, build artifacts.
- Root `README.md` — new local dev bootstrap.
- Root `package.json` / `pnpm-workspace.yaml` — include `apps/web` in the workspace.

#### `[DELETE]` — after cutover
- `backend/` — entire legacy app, after `legacy-v1` tag and 2 weeks stable.
- `frontend/` — legacy Vite app, replaced by `apps/web`; archived via `legacy-v1` tag.
- `backend/src/generated/**` — generated Prisma artifacts must never be committed.
- `backend/package-lock.json` — replaced by `pnpm-lock.yaml`.
- Dead dependencies (`mongoose`, unused `nodemailer` if Resend-only) — disappear with `backend/`.

### 3.15 Slice backlog

> Slices are **vertical** (contract → service → tests → deploy) and independently shippable. Estimates below are **backend-only**, solo full-time, including tests. The frontend track is estimated separately (§3.15.1). A 20% buffer is expected on top of the total.

---

#### Slice 0 — Foundation & Legacy Freeze
**Estimate:** 1 week
**Goal:** A strict TypeScript monorepo that boots the full infrastructure locally, with CI green.

**Deliverables**
- pnpm + Turborepo, strict TS configs, Biome, shared tsconfig.
- Shared packages scaffolded (`config`, `errors`, `observability`, `contracts`).
- Compose skeleton: Postgres, Redis, NATS JetStream, MinIO. **MinIO is local/CI only** and pinned to
  `bitnamilegacy/minio:2025.7.23-debian-12-r5` because `minio/minio` was removed from Docker Hub.
  Production uses Cloudflare R2; no product code depends on which S3 implementation is behind the endpoint.
- `.env.example`, config validation, healthcheck pattern.
- `apps/gateway` Fastify skeleton and `apps/web` Next.js skeleton included in the workspace from day one.
- CI: install → lint → typecheck → test → proto lint → web build.
- Tag legacy backend **and frontend** `legacy-v1`; add `backend/README-LEGACY.md`.

**Acceptance**
- [x] `pnpm install && pnpm build && pnpm test` passes from clean checkout.
- [x] `docker compose -f infra/compose/docker-compose.core.yml up` reaches healthy.
- [x] A hello-world Fastify service and a hello-world gRPC call work.
- [x] NATS publish/consume round-trip works in an integration test.
- [x] `apps/web` (Next.js) builds and serves a placeholder page.
- [x] CI runs in < 5 minutes.

**Out of scope:** any product endpoint, any data migration.

---

#### Slice 1 — Identity Service + Gateway + TypeScript Cutover
**Estimate:** 2.5 weeks
**Goal:** Replace the legacy auth with a typed identity service and a public gateway. Frontend auth works end-to-end.

**Deliverables**
- `identity-service`: register, verify email, login, refresh rotation + reuse detection, logout, `/me`, password reset (P1).
- `edge-gateway`: Fastify, OpenAPI, cookies, CSRF double-submit, rate limits, error envelope, request IDs, JWT verification.
- gRPC contracts for identity; `packages/auth`.
- Email sending via NATS → notification stub (real worker in Slice 6).
- Frontend FE0 (auth screens) can start in parallel once the OpenAPI auth contract is published.

**Acceptance**
- [x] Register → verify → login → refresh → logout works against the gateway. *(curl flow against live Postgres; `tests/integration/auth-flow.test.ts` over real gRPC)*
- [x] Refresh token is stored hashed; replay of an old refresh token revokes the family and returns 401. *(integration test asserts 64-hex hashes and family revocation)*
- [x] Access token TTL 15 min; refresh TTL 30 days. *(asserted on the signed JWT `exp - iat` = 900)*
- [x] Rate limits: 5 login attempts/min/IP, 3 registrations/min/IP. *(gateway unit tests with per-route overrides)*
- [x] CSRF blocks state-changing requests without a valid token. *(gateway unit tests + SDK retry-on-rotation test)*
- [x] Authz matrix tests pass (user cannot call admin routes). *(anonymous 401, USER 403, ADMIN 200)*
- [x] FE0 auth screens authenticate against the gateway with no legacy backend running. *(browser run: register → verify → login → reload keeps session → sign out)*

**Delivered**
- `services/identity`: Prisma schema (User, Session, VerificationToken, PasswordResetToken, AuditLog), repository interface with memory + Prisma implementations, Argon2id passwords, event publisher (memory + JetStream).
- `apps/gateway`: Fastify with zod type provider, OpenAPI at `/openapi.json`, cookie + CSRF + auth plugins, per-route rate limits, shared error envelope with `requestId`.
- `packages/auth`: HS256 JWT, opaque token generation/hashing, CSRF and cookie policy helpers.
- `packages/sdk`: browser client typed from `apps/gateway/openapi.json` (CSRF bootstrap, single-flight refresh, `ApiError`).
- `apps/web` FE0: Tailwind v4 tokens, session provider (TanStack Query), register / verify-email / login screens, header with sign-out.
- `.github/workflows/ci.yml`: protobuf, OpenAPI, and SDK drift checks.

**Risks:** cookie domain/CORS misconfig; migration of existing hashes.

---

#### Slice 2 — Catalog Service: Problems, Testcases, Sanitization
**Estimate:** 2 weeks
**Goal:** Server-authoritative problem catalog with safe public projections.

**Deliverables**
- `catalog-service`: Problem, ProblemExample, ProblemTemplate, TestCase, ReferenceSolution.
- Admin CRUD + publish/version.
- Public list (filters, keyset pagination, search via Postgres FTS) and sanitized detail.
- Testcase blobs to R2 (production) / MinIO (local); metadata + hashes in DB.
- Reference-solution validation through the execution service (contract only; real execution in Slice 3).
- Redis cache with event-driven invalidation.
- **Remove the two critical legacy defects** by design: no hidden test data in public payloads; no client-supplied expectations.

**Acceptance**
- [x] `GET /problems/:id` returns statement/examples/templates only — never `testcases` or `referenceSolutions`.
- [x] `GET /problems` supports `difficulty`, `tag`, `pattern`, `source`, `q`, `cursor`, `limit`. Queries use keyset pagination and have supporting indexes.
- [x] Admin publish requires a successful validation RPC for the current draft revision. The integration suite supplies a test validator. Slice 3 implements real execution.
- [x] Cache invalidation on `catalog.problem.updated` is observable in traces.
- [x] Contract tests assert the public projection shape.

**Out of scope:** patterns/lessons (Slice 4).

---

#### Slice 3 — Execution Pipeline + Async Submissions
**Estimate:** 3 weeks
**Goal:** Trustworthy, queue-backed judging with submissions and progress.

**Deliverables**
- `execution-service`: NATS consumer, lease/ack, Judge0 batching, backoff+jitter polling, per-test and per-job timeouts, bounded retries, DLQ, verdict computation.
- Language config for **Python, JavaScript, Java, C++** (Judge0 language IDs, templates, smoke tests).
- `practice-service`: submission lifecycle (`202`), idempotency, history, per-problem results, solved/progress updates.
- Quotas: runs/min, submits/min, concurrent jobs per user; global max-in-flight.
- SSE status endpoint (P1) or polling fallback.
- Judge0 compose profile with pinned version and worker cap.
- Kill switch `EXECUTION_ENABLED`.

**Acceptance**
- [ ] `POST /submissions` returns `202` in p95 < 150 ms. Concurrent retries with the same `Idempotency-Key` return the same submission in integration tests.
- [x] `SUBMIT` uses server-side hidden testcases. The API rejects caller-supplied expected output.
- [x] `RUN` uses public testcases or custom stdin.
- [ ] A submission with 10 tests reaches a verdict in p95 < 8 s under target load.
- [x] Live CodeBox smoke covers four languages, a ten-case batch and timeout mapping. A gateway-to-verdict test uses live CodeBox with local Postgres and JetStream. The p95 load targets are tracked separately above.
- [x] A claimed job is redelivered and completed once after its worker disconnects without acknowledgement.
- [x] Accepted submissions record solved progress once per user and problem. Result replays leave the solved count unchanged.

**Out of scope:** SSE UI polish; per-pattern analytics.

---

#### Slice 4 — Patterns & Learning CMS
**Estimate:** 2.5 weeks
**Goal:** Ship the differentiator: pattern library with recognition cues, lessons, reference code, and linked practice.

**Deliverables**
- `catalog-service` extensions: Pattern, PatternCue, PatternLesson, PatternProblem.
- Admin CMS: draft → preview → publish, versioning, audit log.
- Public endpoints: pattern list (filter/sort), pattern detail, linked problems.
- Seed 8–10 flagship patterns (content from Q2) with cues, anti-signals, pitfalls, complexity, reference code.
- Progress: pattern loop detection (view + solve), mastery rules.

**Acceptance**
- [ ] Pattern detail returns definition, ordered cues, anti-signals, pitfalls, complexity, reference code per language.
- [ ] Each cue is concrete and checkable (content review checklist).
- [ ] Linked practice list is ordered and filterable.
- [ ] Completing read + ≥1 accepted linked problem marks the loop complete exactly once.
- [ ] Publishing is audited; drafts are invisible publicly.
- [ ] Cache invalidation on publish works.

**Out of scope:** AI-generated content, community contributions.

---

#### Slice 5 — Sheets & Python Ingestion
**Estimate:** 3.5 weeks
**Goal:** Bring-your-own-sheet works end-to-end with graceful degradation.

**Deliverables**
- `practice-service`: Sheet, SheetItem, ImportJob; upload to object storage (R2/MinIO); Google Sheets URL handling.
- `ingestion-service` (Python):
  - Parsers: CSV, XLSX (header mapping), Google Sheets export.
  - URL resolver → `(source, sourceProblemId)`.
  - Scrapers: LeetCode (GraphQL where possible), GFG, HackerRank (Playwright fallback).
  - Normalizer → canonical `ProblemDraft`; dedupe; SSRF guard; robots/rate-limit compliance.
  - NATS consumer + gRPC preview.
- Import orchestration in practice: publish → consume resolved/failed → `IMPORTED` / `LINK_ONLY` / `DUPLICATE` / `FAILED`; retry per item.
- Always-present **Go to source**.

**Acceptance**
- [ ] Upload 100-item CSV/XLSX and a Google Sheets URL; preview shows mapped columns.
- [ ] ≥80% of resolvable items import; the rest are `LINK_ONLY` or `FAILED` with a working source link.
- [ ] Re-import is idempotent (no duplicate sheet items or problems).
- [ ] Scraping a non-allowlisted host is blocked (SSRF test).
- [ ] A source outage degrades to `LINK_ONLY`; the job completes as `PARTIAL`.
- [ ] 100-item import completes p95 < 3 min.
- [ ] Fixture tests cover each scraper; failures are isolated per item.

**Out of scope:** Codeforces/CodeChef/AtCoder; PDF/DOC parsing; scheduled refresh (P2).

---

#### Slice 6 — Notifications, Hardening & Observability
**Estimate:** 1.5 weeks
**Goal:** Production hygiene: async email, security hardening, dashboards, backups.

**Deliverables**
- `notification-service`: NATS consumer, Resend adapter, templates, retries, DLQ.
- Security: headers (HSTS, CSP baseline), CSRF everywhere, secret management, dependency audit, authz matrix tests, IDOR tests.
- OTel end-to-end traces; Prometheus + Grafana dashboards; alerts.
- Backups: pgBackRest (or `pg_dump` + WAL) to a separate R2 bucket with 7–14 day retention.
- Runbooks: incident, rollback, DLQ replay, Judge0 outage.

**Acceptance**
- [ ] Verification, reset, and import-complete emails are delivered asynchronously; failures land in DLQ.
- [ ] No email is sent in an HTTP request path.
- [ ] Trace from gateway to Judge0 is visible in Grafana for one submission.
- [ ] Alerts fire in a staged test (error rate, DLQ, queue age).
- [ ] Restore drill from backup succeeds within RTO (2 h) and verifies row counts.
- [ ] Security checklist signed off.

---

#### Slice 7 — Performance Rehearsal & Launch Readiness
**Estimate:** 1.5 weeks
**Goal:** Prove the system meets budgets under realistic load, then launch.

**Deliverables**
- k6 scenarios: browse (cache hit/miss), submission bursts, sheet import bursts, auth.
- Index review, query plans for hot paths, PgBouncer decision, cache tuning, queue tuning.
- Capacity sheet: CPU/RAM per service, Judge0 worker count, headroom.
- Chaos checks: kill execution worker, stop NATS, stop Judge0, fill disk threshold.
- Launch checklist + rollback rehearsal.

**Acceptance**
- [ ] All §3.10 budgets met or explicitly renegotiated.
- [ ] Sustained 50 concurrent users browsing + 10 concurrent submissions for 30 min with 5xx < 0.5%.
- [ ] Judge0 outage → submissions remain `QUEUED`; recovery drains queue without duplicates.
- [ ] Rollback rehearsed in < 60 s (image tag) and < 15 min (schema).
- [ ] Capacity sheet reviewed; alert thresholds set.

---

#### Slice 8 (post-MVP) — Kubernetes Readiness
**Estimate:** 2–3 weeks, only if the VM saturates
**Deliverables:** Helm charts, HPA, PDBs, separate Postgres instances per service, multi-node Judge0, mTLS, external secret manager.

**Trigger:** sustained CPU > 70%, queue age > 60 s during peak, or a second region requirement.

---

### 3.15.1 Frontend track (Next.js 15, backend-first)

The frontend is rewritten in `apps/web` (Next.js 15). **It starts after the backend contract for each screen is published**, and the SDK is regenerated. FE slices are **vertical screens**, not components.

**Phase 1 — minimal UI (runs during backend Slices 1–6, ships with the backend MVP):**

| Slice | Scope | Depends on | Est. |
|---|---|---|---|
| FE0 | App shell, design tokens, generated SDK, auth screens (register/verify/login), session handling | Slice 1 contract | 1.5w |
| FE1 | Problem workspace (Monaco, language switch, run/submit, results, history, Go to source) | Slice 3 contract | 2.5w |
| FE1.5 | Minimal error/loading/empty states for the two flows; API-only sheet testing (no sheet UI yet) | FE0–FE1 | 0.5w |

**Phase 1 total:** ~4.5 weeks. This is the dogfood UI; it is not the marketing surface.

**Phase 2 — full learning UI (starts after Phase 1 is stable):**

| Slice | Scope | Depends on | Est. |
|---|---|---|---|
| FE2 | Pattern library + pattern detail (SSR/SSG, cues, anti-signals, reference code, linked problems) | Slice 4 contract | 2w |
| FE3 | Sheets UI (upload, column mapping preview, import progress, per-item outcomes, practice list) | Slice 5 contract | 2w |
| FE4 | Progress-lite (patterns in progress, solved counts, next recommendation) | Slice 4 contract | 1w |
| FE5 | Polish: a11y pass, responsive workspace, E2E happy paths, SEO metadata | FE0–FE4 | 1.5w |
| FE6 (deferred) | Admin CMS UI | Slice 4 | 2w |

**Phase 2 total:** ~6.5 weeks (FE6 excluded).

**Frontend non-negotiables:** no tokens in `localStorage`; no hidden testcase data in payloads/bundles; Monaco lazy-loaded; pattern pages SSR/SSG for SEO; WCAG AA contrast; keyboard-accessible run/submit.

---

### 3.16 Slice dependency graph

```mermaid
flowchart LR
    S0[0 Foundation] --> S1[1 Identity + Gateway]
    S0 --> S2[2 Catalog Problems]
    S1 --> S3[3 Execution + Submissions]
    S2 --> S3
    S2 --> S4[4 Patterns + CMS]
    S3 --> S5[5 Sheets + Ingestion]
    S4 --> S5
    S5 --> S6[6 Notifications + Hardening]
    S3 --> S6
    S6 --> S7[7 Performance + Launch]
    S7 --> S8[8 K8s readiness]

    S1 -.-> FE0[FE0 Auth]
    S3 -.-> FE1[FE1 Workspace]
    S4 -.-> FE2[FE2 Patterns]
    S5 -.-> FE3[FE3 Sheets]
    S4 -.-> FE4[FE4 Progress]
    FE0 --> FE1 --> FE2 --> FE3 --> FE4
    FE1 --> FE5[FE5 Polish]
    FE4 --> FE5
```

**Delivery order:** Phase 1 = backend Slices 0–6 + FE0/FE1 (minimal UI). Phase 2 = FE2–FE5 (full learning UI). Frontend Phase 1 starts as soon as the Slice 1/3 contracts land; a second developer can run the full FE track in parallel.

### 3.17 Definitions

- **Definition of Ready:** contract updated, acceptance criteria written, test plan identified, rollout/rollback noted.
- **Definition of Done:** code + tests + OpenAPI/proto updated + migration + observability + docs + deployed to staging + acceptance criteria green.
- **Slice workflow:** branch → contract → implementation → tests → load check (if hot path) → PR with checklist → deploy staging → acceptance → merge/deploy.

### 3.18 ADRs (recorded decisions)

| ADR | Decision | Status |
|---|---|---|
| ADR-001 | TypeScript strict + Fastify 5 for all Node services | Accepted |
| ADR-002 | gRPC/Protobuf for sync; NATS JetStream for async; no REST between services | Accepted |
| ADR-003 | Database-per-service (separate DBs, one Postgres server for MVP) | Accepted |
| ADR-004 | Server-authoritative testcases; client expectations are ignored for submissions | Accepted |
| ADR-005 | Asynchronous execution with `202` + status handle | Accepted |
| ADR-006 | Python confined to ingestion service | Accepted |
| ADR-007 | Object storage for hidden testcases, reference solutions, sheets, snapshots, using immutable content-addressed keys | Accepted |
| ADR-008 | Pragmatic microservices with a consolidation escape hatch | Accepted |
| ADR-009 | Frontend rewritten in Next.js 15 (App Router), contract-first from gateway OpenAPI | Accepted |
| ADR-010 | Fresh database, no legacy data migration | Accepted |
| ADR-011 | Backend-first delivery; minimal UI (auth + workspace) ships with the backend, full learning UI follows | Accepted |
| ADR-012 | Cloudflare R2 for production object storage; MinIO pinned for local/CI only | Accepted |

**Object storage detail (ADR-012):** application code targets the S3 API through one client. Production
uses Cloudflare R2 (free tier: 10 GB-month, 1M Class A writes, 10M Class B reads, free egress); local
and CI use the pinned MinIO service in Compose. The code uses only Put/Get/Delete/List, multipart, and
presigned URLs, so the backend is swappable. Blobs are stored under **immutable content-addressed keys**
(hash + size recorded in Postgres); the design does not rely on bucket versioning, which R2 does not
fully provide. If object versioning or object lock becomes a hard requirement, Backblaze B2 (versioned
by default, 10 GB always free) is the drop-in fallback behind the same interface.

**Consolidation escape hatch (ADR-008 detail):** if solo velocity suffers, `identity`, `catalog`, and `practice` may be co-deployed as one `core` process **without changing** their packages, databases, gRPC contracts, or events. This is a deployment decision, not an architectural rewrite. Execution and ingestion remain separate.

---

## 4. Validation Protocol & Ground Truth Verification

### 4.1 Test matrix

| Layer | Tool | Scope |
|---|---|---|
| Unit | Vitest / pytest | Verdict computation, quota math, parsers, normalizers, auth helpers |
| Contract | `buf lint`, `buf breaking`, schema tests | Proto compatibility, event payloads, OpenAPI diff |
| Integration | Testcontainers (Postgres, NATS, MinIO) + fake Judge0 (WireMock) | Service DB flows, consumers, idempotency |
| Scraper fixtures | pytest + recorded HTML/JSON | Each source adapter; snapshot canonical draft |
| E2E API | Supertest/undici against compose stack | Auth → browse → run → submit → history → sheet import |
| Security | Authz matrix, IDOR, SSRF, rate-limit, header tests | Gateway + services |
| Load | k6 | Browse, submit, import scenarios |
| Chaos | Compose stop/kill scripts | Worker death, NATS/Judge0 outage, disk threshold |

### 4.2 Critical edge cases (must have explicit tests)

- Duplicate submission with the same idempotency key → one row, one verdict.
- Event redelivery → no duplicate progress increment.
- Judge0 timeout, compile error, runtime error, partial batch completion.
- Hidden testcase payload attempts via any public route → never returned.
- Forged `expected_outputs` in submit body → ignored.
- Refresh-token replay → family revoked, 401.
- Import of an allowlisted URL that redirects to a private IP → blocked.
- Sheet with duplicate URLs → deduped, not duplicated.
- Scraper returns incomplete data → `LINK_ONLY`, not a broken problem.
- Redis/NATS unavailable → defined degradation (cache bypass / 503 with `Retry-After`), not a crash.
- Payload limits: oversized code/stdin/sheet → 413 with a clear error.

### 4.3 Manual acceptance procedure (per slice)

1. Boot the relevant compose profile from a clean volume.
2. Run migrations; run seed data.
3. Execute the slice's acceptance checklist manually in a browser.
4. Inspect traces in Grafana for the happy path and one failure path.
5. Run the slice's load smoke (if applicable).
6. Record evidence (screenshots, trace IDs, query plans) in the PR.

### 4.4 Ground truth checks before coding each slice

- Re-read the relevant legacy controller to confirm behavior being replaced.
- Confirm the contract is committed before implementation.
- Confirm the data migration (if any) has a dry-run and row-count/checksum comparison.
- Confirm feature flag and rollback path exist.

---

## 5. Rollback Strategy & Failure Containment

### 5.1 Instant rollback (under 60 seconds)

- Images are tagged with the git SHA and pinned in compose. Rollback = set the previous tag and `docker compose up -d <service>`.
- Gateway routes are feature-flagged (`AUTH_V2`, `EXECUTION_V2`, `IMPORT_V2`). Disable the flag to route back to the previous implementation during transition.
- No in-place schema destruction. Migrations are **expand/contract**: add columns/tables first; remove only after one stable release.

### 5.2 Data safety

- Pre-migration backup (`pg_dump` + object storage manifest).
- Migrations run in a transaction where supported; otherwise, idempotent scripts with a recorded version.
- Restore drill monthly; RPO 15 min, RTO 2 h (MVP).
- Object storage: immutable content-addressed keys; private buckets only; no hidden testcase or reference solution is publicly readable. R2 lifecycle rules prune orphaned uploads.

### 5.3 Degradation modes

| Failure | Behavior |
|---|---|
| Judge0 down | Submissions stay `QUEUED`; gateway returns `202`; alert fires; queue drains on recovery. |
| Execution service down | NATS retains work; redelivery after restart; no duplicate verdicts (idempotent). |
| NATS down | Mutating endpoints return `503` + `Retry-After`; reads continue. |
| Redis down | Rate limiting fails **closed** for auth-sensitive routes; cache bypassed for reads. |
| Ingestion down | Import jobs stay `QUEUED`; user sees status; retry available. |
| Scraper source broken | Items become `LINK_ONLY`; import job completes `PARTIAL`. |
| Postgres down | 503 for affected service; health checks fail; alert; no silent data loss. |
| Object storage down | Execution cannot fetch hidden tests → `FAILED` with retryable flag; alert. |

### 5.4 Circuit breakers & backpressure

- Judge0 adapter: circuit breaker (failure threshold, half-open probe).
- Scrapers: per-source circuit breaker + concurrency cap + cache.
- NATS consumers: `max_in_flight` per worker; queue depth metric drives `503` at the gateway when saturated.
- DB: pool limits, `statement_timeout`, slow-query logging.

### 5.5 Incident runbook (minimum)

1. Detect (alert) → 2. Declare severity → 3. Stop the bleeding (flag off / scale worker / pause consumer) → 4. Preserve evidence (logs, traces, queue snapshots) → 5. Recover (rollback or replay) → 6. Verify → 7. Post-mortem within 48 h with a prevention action.

---

## 6. Immediate Next Steps

1. **Delivery order approved:** backend-first, Next.js 15 for the rewrite, minimal UI in Phase 1, full learning UI in Phase 2.
2. **Start Slice 0** — monorepo, CI, Compose, shared packages, `apps/gateway` + `apps/web` skeletons. No product behavior changes.
3. **Freeze `backend/` and `frontend/`** with the `legacy-v1` tag before any new code lands.
4. **Resolve Q2/Q4/Q6 as their slices approach:** launch pattern set (Slice 4), scraping legal review (Slice 5), email domain/sender verification (Slice 6).
