# PRD: LeetLab — Pattern-First DSA Learning & Practice Platform

**Status:** Draft v1.0 (awaiting sign-off)
**Author:** Product / Architecture
**Last Updated:** 2026-12-13
**Version:** 1.0
**Stakeholders:** Founder/Lead Engineer, Frontend, Content (patterns), Ops

---

## 0. Spec Acceptance

`spec.md` is accepted as the product north star. It is intentionally high-level; this PRD resolves its ambiguities and records the assumptions that were confirmed with the founder.

| Spec statement | Resolution in this PRD |
|---|---|
| LeetCode-type app with code execution, test runs, custom test cases | **Table stakes**, delivered as an async, quota-controlled execution service. Not the differentiator. |
| Learning-first, pattern-based DSA platform | **Primary differentiator.** Pattern library, recognition cues ("how do I know this is two-pointer?"), guided intuition, reference code, pattern-linked practice. |
| Upload a personal sheet; system scrapes problems from source | **Primary differentiator.** Sheets accept CSV / XLSX / Google Sheets URL. Scrapers initially support LeetCode, GeeksforGeeks, HackerRank. |
| "Go to source" button | Always present, even when import fails. Import failure must never block practice. |
| Fully pattern-based learning + practice platform | MVP = pattern library + guided pattern pages + in-platform problem workspace + sheets + progress. |

**Explicitly deferred from the spec's broad language:** contests, leaderboards, social features, AI hints, multi-file projects, system design, mobile apps, paid plans.

---

## 1. Problem Statement

DSA learners do not fail because they lack problems. They fail because they lack **pattern recognition**: the ability to look at a new problem and say "this is a sliding-window problem because the constraint is a contiguous subarray and I need an extremal value."

Today a learner:

1. Collects sheets from YouTube, seniors, or repositories.
2. Jumps between LeetCode, GeeksforGeeks, HackerRank, and Codeforces.
3. Solves problems in isolation, so the same idea is re-learned from scratch.
4. Has no single place that answers "what patterns do I actually know?" or "what should I practice next?"
5. Loses progress and streaks across platforms.

The result is high effort, low retention, and weak interview performance despite hundreds of solved problems.

**Evidence status (honest gap):** This PRD is currently hypothesis-driven. No structured user interviews or behavioral analytics exist yet. The founder's own experience and the existence of pattern-first products (NeetCode, AlgoMonster, Educative's Grokking) are the current evidence. **Validation plan is in §9.**

### Why now
- The backend already has the hard-to-rebuild pieces: auth, Judge0 integration, problem CRUD, submissions.
- What is missing is exactly the differentiator (patterns, sheets, ingestion) and production-grade foundations.
- The current backend has correctness and security defects that block any public launch (see §A.1).

---

## 2. Vision & North Star

**Vision:** The place where a learner masters every DSA pattern — understand *why* a pattern applies, practice it in order, and bring their own sheet without leaving the platform.

**North Star Metric:** **Weekly Pattern Loops Completed (WPLC)** — a user views a pattern's recognition cues, then solves at least one linked problem, within a 7-day window. This captures learning, not just screen time.

**Supporting metric:** **Sheet Import Success Rate** — percentage of uploaded sheet items that reach a usable state (imported problem or valid source link) within 5 minutes.

---

## 3. Goals & Success Metrics

| Goal | Metric | Baseline | Target (90 days post-MVP) | Window |
|---|---|---|---|---|
| Activation | % of new verified users who submit ≥1 problem within 24h | 0 (new) | ≥ 40% | 90 days |
| Pattern learning | % of activated users who complete ≥1 pattern loop | 0 | ≥ 25% | 90 days |
| Sheet value | % of uploaded sheets with ≥80% items usable | 0 | ≥ 70% of sheets | 90 days |
| Import reliability | p95 time to process a 100-item sheet | n/a | < 3 minutes | 90 days |
| Execution trust | "Accepted" verdicts produced from client-supplied expected output | Unknown (currently possible) | **0, hard invariant** | Continuous |
| Execution latency | p95 queue-to-verdict for 10 testcases | n/a | < 8 seconds | 90 days |
| Reliability | 5xx rate on public API | n/a | < 0.5% | 90 days |
| Retention | D7 / D30 returning learners | 0 | 25% / 12% | 90 days |
| Cost | Judge0 compute cost per 1,000 submissions | n/a | Tracked, < $0.50 target | 90 days |

> Targets are initial bets, not commitments. Re-baseline after the first 100 activated users.

---

## 4. Non-Goals (MVP)

- **Not** a LeetCode clone competing on problem volume. We do not need 3,000 original problems.
- **Not** a contest platform. No rated contests, no live rankings.
- **Not** a social network. No follows, feeds, or discussion forums in MVP.
- **Not** an AI tutor. No LLM hints or generated editorials in MVP.
- **Not** a multi-language execution playground. Only the launch language set (Python, JavaScript, Java, C++).
- **Not** a full LMS. No cohorts, assignments, or teacher dashboards in MVP.
- **Not** mobile-native. Responsive web only.
- **Not** a scraper for every platform. LeetCode, GFG, HackerRank only at launch.

---

## 5. Personas & User Stories

### Persona A — "The Sheet Collector" (primary)
Final-year student or early-career engineer. Has a 300-problem sheet. Wants one place to track and solve, without re-typing problem links.

**Story A1 — Import my sheet**
As a learner with a spreadsheet, I want to upload it and have problems resolved automatically, so that I can start practicing without manual entry.

Acceptance criteria:
- [ ] Accepts `.csv`, `.xlsx`, and a public Google Sheets URL.
- [ ] Shows a parsed preview with detected columns and lets me map title/URL/difficulty/tags before import.
- [ ] Per-item outcome is visible: `imported`, `linked-only`, `duplicate`, `failed` (with reason).
- [ ] A failed item still exposes a working **Go to source** link.
- [ ] Import runs asynchronously; the UI can be closed and reopened.
- [ ] Re-uploading the same sheet does not create duplicate items.

**Story A2 — Practice from my sheet**
As a learner, I want to open a sheet item, read the problem in-platform, run code, and submit, so that I do not context-switch.

Acceptance criteria:
- [ ] Problem statement, examples, constraints, and code templates render in the workspace.
- [ ] I can run public/sample tests and my own custom stdin.
- [ ] Submission executes against **server-side hidden tests only**.
- [ ] I can always click **Go to source** to open the original problem.
- [ ] My solved state and attempts update immediately after verdict.

### Persona B — "The Pattern Seeker" (primary)
Learner who has solved problems but cannot recognize patterns under interview pressure.

**Story B1 — Learn a pattern**
As a learner, I want a pattern page that teaches me how to recognize it, so that I can classify new problems confidently.

Acceptance criteria:
- [ ] Page shows: plain-language definition, **recognition cues**, **when NOT to use it**, complexity, common pitfalls.
- [ ] Each cue is a concrete, checkable signal (e.g., "input is sorted and you need a pair summing to target").
- [ ] Page includes reference implementations per supported language.
- [ ] Page lists pattern-linked practice problems ordered by difficulty.
- [ ] Completing the read + ≥1 linked problem marks the pattern loop complete.

**Story B2 — Know what to do next**
As a learner, I want a progress view of patterns, so that I know my gaps.

Acceptance criteria:
- [ ] Shows patterns not started / in progress / mastered.
- [ ] Shows solved counts by difficulty and by pattern.
- [ ] Recommends the next pattern based on prerequisites and completion.

### Persona C — "The Admin/Curator" (founder)
**Story C1 — Author learning content**
As the curator, I want to create and publish patterns, cues, lessons, problems, and testcases, so that the learning content stays high quality.

Acceptance criteria:
- [ ] Draft → preview → publish workflow.
- [ ] Version history; publishing is auditable.
- [ ] Testcases are marked public (sample) or hidden; hidden data is never returned by public APIs.
- [ ] Reference solutions are validated by executing against testcases before publish.
- [ ] Problem can be linked to multiple patterns.

---

## 6. Solution Overview

### 6.1 Product surfaces

1. **Pattern Library** — browse patterns by category (Two Pointers, Sliding Window, Binary Search, Graphs, DP, etc.), difficulty, and prerequisite.
2. **Pattern Detail** — the moat. Definition, recognition cues, anti-signals, complexity, pitfalls, reference code, linked problems, progress.
3. **Problem Workspace** — Monaco editor, language selector, statement panel, sample tests, custom input, run, submit, results, submission history, Go to source.
4. **Sheets** — upload/import wizard, mapping, job progress, per-item outcomes, sheet practice view.
5. **Progress** — pattern loops, solved counts, recent activity, next recommendation.
6. **Admin CMS** — problems, patterns, cues, lessons, testcases, publish/version.
7. **Auth** — register, verify email, login, refresh, logout, password reset.

### 6.2 Core flows

```mermaid
flowchart TD
    A[New user] --> B[Verify email]
    B --> C{Intent}
    C -->|Learn patterns| D[Pattern Library]
    D --> E[Pattern Detail: recognition cues + reference code]
    E --> F[Linked practice problems]
    F --> G[Problem Workspace]
    C -->|Bring my sheet| H[Upload sheet]
    H --> I[Parse + map columns]
    I --> J[Async import: scrape + normalize + dedupe]
    J --> K[Sheet practice list]
    K --> G
    G --> L[Run / Submit]
    L --> M[Async execution + verdict]
    M --> N[Progress updated]
    N --> D
```

### 6.3 Key design decisions

| Decision | Choice | Trade-off |
|---|---|---|
| Execution model | **Asynchronous queue + worker pool**, not in-request polling | UI needs a status mechanism; we gain reliability and burst absorption. |
| Testcase authority | **Server-side only** for submissions | Cannot support fully custom judging; that is intentional. |
| Scraping strategy | **Best-effort scrape + always-available source link** | Some imports degrade to link-only; product remains useful. |
| Pattern content | **Curated via admin CMS** | Slower to scale, but this is the trust moat. |
| Service topology | **Pragmatic microservices** (7 deployables), not nano-services | More ops than a monolith; isolated execution and Python ingestion justify it. |
| Internal transport | **gRPC/Protobuf for sync, NATS JetStream for async**; no REST between services | More upfront contract work; strong typing and backpressure. |
| Deployment | **Docker Compose on one VM now**, K8s-ready boundaries | Manual scaling ceiling; acceptable below 10k MAU. |
| Object storage | **S3 API**: Cloudflare R2 in production, pinned MinIO for local/CI | R2's free tier and zero egress fit MVP volume; partial S3 feature set is mitigated by immutable content-addressed keys. |
| Language | **TypeScript strict** for all Node services; Python only for ingestion | One-time migration cost; long-term correctness. |
| Delivery order | **Backend-first**, then minimal UI (auth + workspace), then full learning UI | The moat UI lands later, but execution/ingestion correctness is proven first. |

### 6.4 Frontend rewrite (backend-first delivery)

The frontend is rewritten, not adapted. **Confirmed stack: Next.js 15 (App Router) + TypeScript**, TanStack Query, Zustand, Tailwind v4 + shadcn/ui, Monaco, and a typed SDK generated from the gateway OpenAPI. Pattern pages are SSR/SSG for SEO; the workspace is a client component.

**Delivery order (confirmed): backend-first, UI later.**
- **Phase 1 — minimal UI to dogfood the backend:** Auth screens + Problem Workspace only. This is the smallest UI that lets us exercise the full auth → run → submit → result loop with real users.
- **Phase 2 — full learning UI:** Pattern library/detail, Sheets, Progress-lite. Built after backend Slices 0–6 are stable.
- **Admin UI:** deferred; content is seeded/published via API/CLI for the MVP.

This ordering protects the hardest, highest-risk work (execution correctness, ingestion, server-authoritative judging) from waiting on design. It also means the first public state is intentionally a *practice* product; the pattern moat UI lands second, before GA.

**Non-negotiables:** accessibility (keyboard editor controls, focus states), mobile-responsive workspace, no hidden-test data in the client bundle, and cache-safe auth (cookies, no tokens in `localStorage`).

---

## 7. Functional Requirements (MVP)

Priority: **P0 = MVP blocker**, **P1 = MVP if time**, **P2 = post-MVP**.

### 7.1 Identity & Access

| ID | Requirement | Priority |
|---|---|---|
| AUTH-1 | Email/password registration with email verification (token expiry, single-use). | P0 |
| AUTH-2 | Login with short-lived access token + rotating refresh token; reuse detection. | P0 |
| AUTH-3 | Logout revokes the session server-side. | P0 |
| AUTH-4 | Password reset via emailed single-use token. | P1 |
| AUTH-5 | RBAC: `USER`, `ADMIN`; admin routes enforced at gateway and service. | P0 |
| AUTH-6 | OAuth (Google, GitHub). | P2 |

### 7.2 Pattern Catalog

| ID | Requirement | Priority |
|---|---|---|
| CAT-1 | Pattern list with category, difficulty, prerequisites, completion state. | P0 |
| CAT-2 | Pattern detail: definition, recognition cues, anti-signals, complexity, pitfalls. | P0 |
| CAT-3 | Reference implementations per supported language. | P0 |
| CAT-4 | Pattern ↔ problem linking, ordered practice list. | P0 |
| CAT-5 | Full-text search across patterns and problems. | P1 |
| CAT-6 | Admin draft/preview/publish + version history. | P0 |

### 7.3 Problem Catalog

| ID | Requirement | Priority |
|---|---|---|
| PROB-1 | Canonical problem model independent of source (`source`, `sourceProblemId`, `sourceUrl`). | P0 |
| PROB-2 | Public list: filter by difficulty/tag/pattern/source, keyset pagination. | P0 |
| PROB-3 | Public detail **never** returns hidden testcases or reference solutions. | P0 |
| PROB-4 | Per-language code templates. | P0 |
| PROB-5 | Public (sample) testcases for Run. | P0 |
| PROB-6 | Hidden testcases for Submit, stored outside the public read path. | P0 |

### 7.4 Execution

| ID | Requirement | Priority |
|---|---|---|
| EXEC-1 | Run with sample tests or custom stdin (no hidden tests). | P0 |
| EXEC-2 | Submit executes against server-side hidden testcases. | P0 |
| EXEC-3 | Supported languages: Python, JavaScript, Java, C++ (config-driven). | P0 |
| EXEC-4 | Per-user quotas: runs/min, submits/min, concurrent jobs. | P0 |
| EXEC-5 | Hard timeouts per test and per job; bounded retries; dead-letter queue. | P0 |
| EXEC-6 | Idempotent submissions (client `Idempotency-Key`). | P0 |
| EXEC-7 | Real-time status via SSE (fallback: polling with backoff). | P1 |
| EXEC-8 | Judge0 batch submission with backoff + jitter polling. | P0 |

### 7.5 Submissions & Progress

| ID | Requirement | Priority |
|---|---|---|
| SUB-1 | `POST /submissions` returns `202` + `submissionId`. | P0 |
| SUB-2 | Submission detail: verdict, per-test results, runtime, memory, code. | P0 |
| SUB-3 | History per user and per problem, paginated. | P0 |
| SUB-4 | Solved state updated only on accepted verdict. | P0 |
| SUB-5 | Progress aggregates by pattern/difficulty. | P0 |
| SUB-6 | Attempts and first-solved timestamps. | P1 |

### 7.6 Sheets & Ingestion

| ID | Requirement | Priority |
|---|---|---|
| SHEET-1 | Create/rename/delete sheets; private by default. | P0 |
| SHEET-2 | Upload CSV/XLSX to object storage; Google Sheets URL import. | P0 |
| SHEET-3 | Parse preview + column mapping (title, URL, difficulty, tags). | P0 |
| SHEET-4 | Async import job with status, progress, per-item outcome. | P0 |
| SHEET-5 | Resolve source URL → source + sourceProblemId. | P0 |
| SHEET-6 | Scrape LeetCode, GFG, HackerRank into a canonical draft. | P0 |
| SHEET-7 | Normalize, dedupe, and create or link canonical problems. | P0 |
| SHEET-8 | Always expose **Go to source**. | P0 |
| SHEET-9 | Retry failed items; re-import is idempotent. | P0 |
| SHEET-10 | Scheduled refresh of stale scraped content. | P2 |

### 7.7 Notifications

| ID | Requirement | Priority |
|---|---|---|
| NOTIF-1 | Transactional email: verification, password reset, import complete. | P1 |
| NOTIF-2 | Retries + DLQ; no email in the request path. | P1 |

### 7.8 Platform & Security

| ID | Requirement | Priority |
|---|---|---|
| SEC-1 | Gateway: rate limiting, security headers, strict CORS, CSRF protection. | P0 |
| SEC-2 | All inputs validated at the edge and at service boundaries. | P0 |
| SEC-3 | Secrets via env/Docker secrets; none in repo. | P0 |
| SEC-4 | Scraper SSRF protection: domain allowlist, no private IPs. | P0 |
| SEC-5 | Scraping respects robots/ToS and rate limits; cache aggressively. | P0 |
| OBS-1 | Health/readiness endpoints per service. | P0 |
| OBS-2 | Structured logs, metrics, distributed traces. | P0 |
| OBS-3 | Alerts: error rate, queue depth, DLQ, DB saturation. | P1 |
| OPS-1 | Migrations are versioned and reversible (expand/contract). | P0 |
| OPS-2 | Nightly backups + monthly restore drill. | P0 |

### 7.9 Frontend

| ID | Requirement | Priority |
|---|---|---|
| FE-1 | Auth screens with cookie-based sessions and clear error states. | P0 (Phase 1) |
| FE-2 | Pattern library and pattern detail optimized for reading and SEO (SSR/SSG). | P1 (Phase 2) |
| FE-3 | Problem workspace with Monaco, language switch, run, submit, results, history. | P0 (Phase 1) |
| FE-4 | Sheets: upload, column mapping, async job progress, per-item outcomes, Go to source. | P1 (Phase 2) |
| FE-5 | Progress-lite view (patterns in progress, solved counts, next recommendation). | P1 (Phase 2) |
| FE-6 | Accessibility: keyboard-first editor actions, visible focus, WCAG AA contrast. | P0 |
| FE-7 | No hidden testcase or reference-solution data in client payloads or bundles. | P0 |
| FE-8 | Typed SDK generated from gateway OpenAPI; no hand-written API types. | P0 |
| FE-9 | Admin UI (pattern/problem CMS). | Deferred (API/CLI for MVP) |

---

## 8. Technical Considerations

Full architecture, contracts, data model, slices, validation, and rollback live in [`docs/IMPLEMENTATION_PLAN.md`](./IMPLEMENTATION_PLAN.md).

**Non-negotiable invariants this PRD imposes on engineering:**

1. A public problem payload must never contain hidden testcases or reference solutions.
2. A `SUBMIT` execution must never use client-provided expected outputs.
3. Every submission is asynchronous, idempotent, timeout-bounded, and quota-controlled.
4. No service-to-service `fetch`/REST. Sync = gRPC; async = NATS JetStream.
5. Python is confined to the ingestion service; it owns no user-facing API.
6. All Node services are TypeScript `strict`, with schema validation at every boundary.
7. Every import item is independently retryable and always retains a source link.

**Known risks**

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Scrapers break (DOM/API changes, anti-bot) | High | High | Fixture-based tests, graceful link-only fallback, adapter isolation. |
| Microservice ops overhead for a solo dev | High | Medium | One compose file, shared packages, consolidation escape hatch (§3.2 of plan). |
| Judge0 resource contention on one VM | Medium | High | Dedicated worker quota, queue backpressure, separate compose profile. |
| Legal/ToS exposure from scraping | Medium | High | Allowlist, robots/ToS review, caching, link-first UX, takedown path. |
| Legacy data migration loss | Low | High | Staged export/verify, reversible migration, backup before cutover. |

**Open questions**

| # | Question | Status | Owner | Needed by |
|---|---|---|---|---|
| Q1 | Is there real user data to migrate? | **Resolved: fresh start, no migration.** | Founder | — |
| Q2 | Which 8–10 patterns are the launch set? | Open | Founder/Content | Slice 4 |
| Q3 | Frontend: adapt or rewrite? | **Resolved: rewrite.** Contract-first, parallel track. | Founder | — |
| Q4 | Scraping legal review completed for LeetCode/GFG/HackerRank? | Open | Founder | Slice 5 |
| Q5 | Launch language set? | **Resolved: Python, JavaScript, Java, C++.** | Founder | — |
| Q6 | Email provider/branding domain ready (Resend sender verification)? | Open | Founder | Slice 6 |
| Q7 | Monetization model (free beta vs paid) — affects quotas and analytics. | Open | Founder | Post-MVP |
| Q8 | Frontend framework for the rewrite: Next.js (SEO) vs Vite SPA? | **Resolved: Next.js 15 (App Router).** | Founder | — |
| Q9 | Delivery order: frontend in parallel or backend-first? | **Resolved: backend-first; minimal UI (coming soon), full UI after backend.** | Founder | — |

---

## 9. Launch Plan

| Phase | Audience | Gate | Rollback trigger |
|---|---|---|---|
| Internal alpha (backend dogfood) | Founder + 3–5 learners | Backend P0 slices pass; zero hidden-test leaks; no client-trusted verdicts; FE-1 + FE-3 usable. | Any data leak or false "Accepted" → halt. |
| Closed beta (learning UI) | 30–50 invited learners | Import success ≥70%; p95 verdict <10s; 5xx <1%; FE-2/FE-4/FE-5 usable. | 5xx >2% or import success <50% for 24h. |
| Public beta | Open signup, capped execution quotas | Metrics on target for 2 weeks; backup restore verified. | Error budget burn >2x. |
| GA | Uncapped (within VM capacity) | 30-day stability + retention signal. | Any security incident → immediate rollback. |

**Post-launch measurement:** review metrics at 30/60/90 days; run 5 user interviews after 30 days; decide whether to invest in AI hints, OAuth, or K8s next based on actual usage.

---

## 10. Appendix

### A.1 Legacy backend assessment (why this PRD forces a rebuild)

The existing Express/JS backend is a valid prototype but cannot carry this product. Verified defects:

| Severity | Finding | Evidence |
|---|---|---|
| Critical | Client can supply `expected_outputs` for submission, so "Accepted" is forgeable. | `execution.controllers.js` `submitCode` takes expected outputs from `req.body`. |
| Critical | Problem detail leaks hidden testcases and reference solutions. | `problem.controllers.js` `getProblemById` returns the full row. |
| High | Execution is synchronous `while(true)` polling in the request path with no timeout. | `libs/judge0.js` `pollBatchResults`. |
| High | Refresh token stored plaintext; refresh path deletes cache then re-reads DB. | `isLoggedin.js`, `schema.prisma`. |
| High | Redis session cache has no TTL; keys are bare user IDs. | `auth.controllers.js` `redis.set(user.id, ...)`. |
| High | No pattern/sheet/import/execution-job domain models. | `schema.prisma`. |
| Medium | Problems are author-owned (`Problem.userId`) instead of a global catalog. | `schema.prisma`. |
| Medium | Global `title @unique` blocks same-titled problems from different sources. | `schema.prisma`. |
| Medium | Uniqueness checks load entire tables (`findMany`) instead of indexed queries. | `problem.controllers.js`. |
| Medium | No central error handler, no request validation outside auth, no tests, no migrations. | Repo-wide. |
| Low | Generated Prisma client and Windows DLLs committed; dead `mongoose` dependency. | `backend/src/generated`, `package.json`. |

### A.2 Competitive reference

- **NeetCode** — strong pattern taxonomy and curated roadmaps; weaker bring-your-own-sheet.
- **AlgoMonster** — excellent pattern intuition content; closed problem set.
- **Grokking (Educative)** — pattern-first courses; not a practice platform.
- **Our wedge:** pattern intuition **+** your own sheet **+** in-platform execution, in one loop.

### A.3 Glossary

- **Pattern loop:** view recognition cues → solve ≥1 linked problem.
- **Canonical problem:** our normalized record for a problem, linked to its source.
- **Link-only item:** a sheet item we could not scrape; it still has a working source URL.
- **Hidden testcase:** server-side test used only for submissions.
