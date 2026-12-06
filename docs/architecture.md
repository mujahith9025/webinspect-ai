# WebInspect AI — System Architecture, ADRs, Limits & Performance Budgets (`docs/architecture.md`)

Authored with `ai-architect`, `deployment-expert`, and `performance-optimizer` against [AGENTS.md](file:///d:/My%20Project/WebInspect%20AI/AGENTS.md), [src/types/inspection.ts](file:///d:/My%20Project/WebInspect%20AI/src/types/inspection.ts), [vercel.ts](file:///d:/My%20Project/WebInspect%20AI/vercel.ts), and [next.config.ts](file:///d:/My%20Project/WebInspect%20AI/next.config.ts).

---

## 1. Read-Only MCP & Tool Connectivity Verification (2026-12-04)

| Server / Tool | Read-Only Check Run | Verified State |
| :--- | :--- | :--- |
| **`github-mcp-server`** | `get_me`, `list_branches` on `mujahith9025/webinspect-ai` | **Connected** (`mujahith9025`, `main` & `phase-0-foundation`). Note: fine-grained MCP PAT lacked `POST /user/repos` (`403`), resolved via `gh` CLI for repo creation; MCP reads/branches/PRs verified. |
| **`vercel-plugin_vercel`** | `get_auth_user`, `list_teams` | **Connected** (`faisulmujahith2005-1679`, team `Projects` / `team_hMAkKjwJVsksfjao53WMxVXL`, `hobby` plan, `concurrentBuilds: 1`). |
| **`supabase_mcp`** | `get_project` (`cyiyadacwuswegvysnte`) | **Connected** (project `webinspect-ai`, `ap-south-1`, `ACTIVE_HEALTHY`, Postgres `17.12.0.002`). |
| **`chrome-devtools`** | `list_pages` | **Connected** (active Chrome target `3: about:blank`). |
| **`playwright`** | `browser_tabs` (`list`) | **Connected** (active Playwright tab `0: about:blank`). |
| **`swarm`** | Tool registration verified (uninvoked) | **Ready / Deferred** — per `AGENTS.md` & tool guardrails, never started unprompted in Phase 0; reserved for independent Phase 1+ modules after shared types lock. |

---

## 2. Web App & API Boundary

- **Runtime**: Next.js `16.5.0` App Router on **Vercel Node.js Fluid Compute** (`26 LTS` default; `300s` max duration, `2 GB` RAM / `1 vCPU` fixed on Hobby, `4.5 MB` body cap). Deprecated `runtime = 'edge'` is strictly banned.
- **PPR & Cache Components**: `cacheComponents: true` and `partialPrefetching: true` enabled in `next.config.ts`. Public shells prerender statically; user/run-specific reads sit inside `<Suspense>` boundaries with explicit `min-height` skeletons (`CLS = 0`).
- **Route Surfaces**:
  - `POST /api/inspections`: Auth check (`@supabase/ssr` `getClaims()`/`getUser()`), URL/SSRF guard, rate cap (max `1` active + `10/hr` per user), creates `sites` + `inspections`, enqueues job (`202`).
  - `GET /api/inspections/[id]` & `GET /api/inspections/[id]/stream`: Paginated findings (`50`/page), Site Core scores, signed Storage URLs, optional SSE stream.
  - `POST /api/inspections/[id]/step`: Bounded step runner fallback when Workflows/Queues pause.
  - `POST /api/inspections/[id]/explain`: Cache-aside AI synthesis via AI SDK 7 + AI Gateway.
  - `POST /api/queues/inspect`: `@vercel/queue` `handleCallback` consumer.
  - `GET /api/health`: Dynamic (`await connection()`) readiness snapshot returning `"configured"` or `"not_measured"`.

### URL & SSRF Guard (`lib/security/url-guard.ts`)
Applied at intake, on every crawled link, and on every `redirect: "manual"` hop (max `5` hops):
1. **Scheme & Host**: Allow only `http:` / `https:`, default ports `80`/`443`, reject embedded credentials and `localhost` / `.local` / `.internal` / `.arpa`.
2. **DNS & IP Blocklist**: `dns.lookup(host, { all: true, verbatim: true })`, unwrap IPv4-mapped IPv6 (`::ffff:`), and reject all private/loopback/CGNAT/link-local/IMDS ranges (`127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`, `100.64.0.0/10`, `::1`, `fc00::/7`, `fe80::/10`, multicast). Pin resolved IP in socket lookup to block DNS rebinding.
3. **Bounds & `robots.txt`**: `10s` TTFB / `20s` total timeout, `2 MB` HTML cap (`512 KB` `robots.txt`), `HEAD`-first link checks, honor `robots.txt` `Disallow` & `Crawl-delay`, max `25` pages / depth `3` / concurrency `2` on Hobby.

---

## 3. Execution Pipeline: Queue, Workflow, Crawler, Analyzers & Scoring

### 3.1 Orchestration (5 Coarse-Grained Steps)
1. **Queue Buffer (`@vercel/queue`)**: Publishes `{ inspectionId, userId }` with `idempotencyKey: inspectionId` (~2 ops/run) and launches `start(inspectSiteWorkflow, [inspectionId])`.
2. **Workflow (`workflow` SDK)**: Bundled into 5 `"use step"` functions (~15–25 events/run so `50k` Hobby events/mo covers ~2,000+ runs):
   - `stepDiscoverAndCrawl`: Fetch `robots.txt`, `sitemap.xml`, and up to `25` same-origin HTML pages; run HTML parser + static rules for `seo` (20%), `links` (15%), `images` (10%), `content` (15%).
   - `stepPageSpeedInsights`: Query PSI API v5 (mobile + desktop seed URL), offloading Lighthouse CWV compute to Google; store raw JSON gzipped in Supabase Storage.
   - `stepBrowserAuditSandbox`: Run ephemeral **Vercel Sandbox** (`@vercel/sandbox`) from cached Chromium + `axe-core` snapshot on seed + up to `4` distinct template pages (`<= 5` pages, `timeout: 3m`, private-CIDR `networkPolicy` deny, `await sandbox.stop()` in `finally`). Capture WCAG 2.2 AA violations and 1 compressed WebP screenshot (`<= 250 KB`).
   - `stepScoreAndRank`: Pure deterministic scoring over `SITE_CORE_LAYERS` (`seo:20, performance:20, accessibility:20, links:15, images:10, content:15`). Layers that fail/cannot run emit `status: "not_measured"`, `score: null`; overall score re-normalizes across measured layers only (or `"not_measured"` if none ran). Ranks findings by `severity × confidence × effort × affectedPages`.
   - `stepAiExplain`: Post-scoring AI explanation/grouping/patch drafting (see §3.2).

### 3.2 AI Explainer & Untrusted-Data Isolation (Rules 3 & 7)
- **Strict Boundary**: AI runs **after** deterministic scoring using `ai` v7 (`streamText` / `generateText` with `Output.object({ schema })`) through Vercel AI Gateway (`"provider/model"` verified via `/v1/models`, authenticated via `VERCEL_OIDC_TOKEN` / `AI_GATEWAY_API_KEY`).
- **Zero Side Effects**: Attach **zero `tools`** to AI calls. AI cannot alter `score`, `severity`, `confidence`, `effort`, `ruleId`, `selector`, `snippet`, or `evidence`, nor add/remove findings.
- **Injection Defense**: Strip HTML comments, `<script>`, `<style>`, and bidirectional control characters; cap fields (`snippet <= 500`, `selector <= 200`); place policy in `instructions` and sanitized findings JSON inside `<untrusted_inspection_evidence trust="none">` in `prompt`. Validate returned `findingKey`/`pageUrl` against the input allowlist and render output as plain text / `<pre><code>` (never `dangerouslySetInnerHTML`).
- **Caching**: Deduplicate via unique `(run_id, prompt_version, input_digest)` in `inspection_ai_explanations`.

---

## 4. Database, Storage, Realtime & Reports (Supabase Free Plan)

- **Core Tables (`public`, RLS enabled on all)**:
  - `sites` (`id`, `user_id`, `origin`, `normalized_host`, `last_inspected_at`)
  - `inspections` (`id`, `site_id`, `user_id`, `target_url`, `status`, `execution_mode`, `overall_score`, `category_scores jsonb`, `summary_counts jsonb`, `pages_discovered`, `pages_crawled`, `ai_summary`, `storage_prefix`, `expires_at`)
  - `inspection_pages` (`id`, `inspection_id`, `user_id`, `url`, `status_code`, `crawl_status`, `page_type`, `metrics jsonb`, `issue_counts jsonb`)
  - `inspection_findings` (`id`, `inspection_id`, `page_id`, `user_id`, 11 required contract fields + `status` `'measured'|'not_measured'`, `ai_group_key`, `CHECK (char_length(snippet) <= 500)`)
  - `inspection_ai_explanations` (`id`, `run_id`, `user_id`, `prompt_version`, `input_digest`, `status`, `model_id`, `gateway_generation_id`, `synthesis_jsonb`, `not_measured_reason`)
  - `inspection_jobs` (`id`, `inspection_id`, `user_id`, `current_step`, `status`, `attempt_count`, `lease_until`, `checkpoint jsonb`)
- **RLS & Indexes**: Denormalized `user_id` on every table with `(select auth.uid()) = user_id` (`TO authenticated`, both `USING` + `WITH CHECK` on `UPDATE`, never deprecated `auth.role()`). Ownership + partial active/runnable/expiry indexes.
- **Storage & Retention**: Never store raw HTML or PSI blobs in Postgres (`500 MB` cap). Store screenshots (`<= 250 KB` WebP), gzipped PSI JSON, and report exports in private bucket `inspection-artifacts` accessed via `60–300s` signed URLs. Prune child findings & Storage objects beyond the latest 5 runs/site or `14` days; keep compact summary rows `90` days.
- **Realtime**: Subscribe to `inspections` / `inspection_pages` deltas only while non-terminal; disconnect immediately on completion (`200` concurrent connection cap).

---

## 5. Architecture Decision Records (Feature 5)

### ADR-01: Agent vs. Deterministic Code Boundary (+ `is-agentic` Role)
- **Decision**: Keep URL validation, crawling, HTML/link/image/content rules, `axe-core`, PSI collection, scoring, and priority ranking **100% deterministic TypeScript**. Restrict AI SDK + AI Gateway strictly to post-scoring synthesis (explanations, grouping, fix drafts) with zero agent tools. Do **not** adopt `eve` / `ToolLoopAgent` autonomous crawling loops (violates Rule 3, latency/cost predictability, and prompt-injection safety).
- **`is-agentic` Skill Clarification**: Verified from `is-agentic/SKILL.md` that `is-agentic` audits a *target website's* AI-agent readiness (`https://is-agentic.com/api/v1/report`), not internal system architecture. We may optionally surface an external `is-agentic` lookup in v2 or run it against our own preview URL.

### ADR-02: No Microfrontends Split (`@vercel/microfrontends`) in v1/v2 & v3 (Phase 16 Re-evaluation)
- **Decision**: Keep WebInspect AI as a **single Next.js 16.5 App Router deployment** in Version 3 Phase 16 (Teams & Client Portfolios); do **not** split `/portfolio` or `/team` into separate `@vercel/microfrontends` zones.
- **v1/v2 Rationale**: (1) Single team with shared **Inspection Ledger** UI tokens, Supabase session cookies, and live **Page Field** state; (2) Vercel Hobby caps concurrent builds at **`1`**, so multi-zone builds serialize PR previews and add `microfrontends.json` + Fallback Environment failure modes; (3) Cross-zone links break Next.js 16 Partial Prefetching (`partialPrefetching: true`); (4) Heavy Playwright/crawl compute isolates cleanly in backend steps/Sandbox without splitting the frontend.
- **v3 Phase 16 Re-evaluation**: Multi-tenancy (`organizations`, `organization_members`, `client_folders`, `client_folder_members`, `org_id` + `folder_id` Postgres RLS policies, active-org `HttpOnly` cookie, and org-scoped API/AI guards) solves client-data isolation cleanly at the database, API, Storage, and AI tool boundary without splitting UI deployments. Keeping `/portfolio`, `/team`, `/overview`, `/issues`, `/reports`, and `/ask` inside one Next.js app preserves instant `partialPrefetching`, unified Inspection Ledger tokens, and single-build CI/CD under Hobby (`concurrentBuilds: 1`).
- **Revisit Trigger (v4 / Enterprise Scale)**: Split with `@vercel/microfrontends` (`microfrontends.json`) only when WebInspect AI upgrades to **Vercel Pro/Enterprise** with independent frontend teams deploying separate release cadences or isolated white-label client portal zones under custom client domains (`Vercel for Platforms`).

### ADR-03: Vercel Marketplace Integrations Worth Adding
Evaluated via `marketplace` guidance (deferred until explicitly approved by user per Rule 8):
1. **Sentry** (`observability` / error tracking, Phase 2–3): Captures unhandled crawler/Workflow exceptions and Next.js SSR traces without adding custom log infrastructure.
2. **Upstash Redis** (`storage` / `ratelimit`, Phase 2): Serverless HTTP Redis (`@upstash/redis`) for per-IP/per-user sliding-window crawl rate limits and short-TTL PSI deduplication if Postgres rate-checks add load.
3. **Resend** (`messaging`, v2 / Phase 4): Transactional email notifications for scheduled re-inspection regression alerts.
*(Excluded: Shopify/Stripe unless paid plans are introduced; Clerk/Auth0/Neon because stack locks **Supabase** for Auth, Postgres, Storage, and Realtime.)*

---

## 6. Current Plan Limits, Cost & Fallbacks (Feature 6)

Verified on `2026-12-04` for your **Vercel Hobby (`$0/mo`, non-commercial)** and **Supabase Free (`$0/mo`)** accounts:

| Service | Current Plan Allowance / Limits | Behavior When Exceeded | Concrete Fallback in WebInspect AI |
| :--- | :--- | :--- | :--- |
| **Vercel Functions** | `300s` max duration, `4` CPU-hrs, `360` GB-hrs, `1M` invocations/mo, `4.5 MB` body, `1` concurrent build | Hobby features pause until 30-day cycle reset | Cap crawl to `25` pages/run (tighten to `10` if near cap); offload heavy payloads to Supabase Storage signed URLs; keep `1` app repo. |
| **Vercel Queues** | `1M` ops/mo (metered in `4 KiB` chunks), `100 MB` max msg, `7d` max TTL | Pauses until cycle reset | Fall back directly to `inspection_jobs` lease table in Postgres via `POST /api/inspections/[id]/step`. |
| **Vercel Workflow** | `50,000` events/mo, `1 GB` written (`Data Retained` restricted on Hobby) | Pauses until cycle reset | Bundle runs into 5 coarse steps (~20 events/run). If paused, execute stages sequentially via `inspection_jobs` state machine + client SSE/resume triggers. |
| **Vercel Sandbox** | `5` active CPU-hrs/mo, `420` GB-hrs/mo, `45m` max session | Sandbox creation pauses until cycle reset | Audit `<= 5` template pages (`<= 3m` timeout). If paused: run HTML parser + PSI Lighthouse checks and mark browser-only `axe-core` rules **`"not measured"`** (`reason: sandbox_quota_paused`), or route to optional external Playwright worker (`BROWSER_WORKER_URL`). |
| **Vercel AI Gateway** | `$5/mo` free credits on eligible models, `0%` token markup, lower free-tier RPM | Returns `402 insufficient_funds` or `429` | Fail over across gateway `models` list on `429`; on `402`/persistent `429`, set AI synthesis to **`"not measured"`** and show deterministic rule `whyItMatters` + `howToFix` templates (never mock AI). |
| **Supabase Free** | `500 MB` DB, `1 GB` Storage, `5 GB` egress, `200` concurrent Realtime, `50k` MAU, `2` active projects (`1` used by `safesteps`, `1` by `webinspect-ai`), pauses after `7d` inactivity | Pauses after 7d idle; DB/Storage errors past cap | Keep HTML/PSI blobs out of Postgres; compress WebP screenshots (`<= 250 KB`); auto-prune >5 runs/site or >14d; disconnect Realtime on terminal status; daily lightweight `/api/health` keepalive ping. |
| **PageSpeed Insights API** | Free (`$0`) with Google Cloud API key: `25,000` req/day, ~`240` req/min | HTTP `429 RESOURCE_EXHAUSTED` | Cache normalized PSI summary `30m` per `(urlHash, strategy)`; exponential backoff with jitter on `429`; if still blocked, set `performance` layer to **`"not measured"`** (never `"passed"`). |

---

## 7. Performance Budgets & Verification (`performance-optimizer`, Feature 8)

### 7.1 Core Web Vitals & DOM Targets
- **`LCP <= 2.5s`** (median target `<= 1.6s` on Fast 3G + 4x CPU)
- **`INP <= 200ms`** (median target `<= 100ms`, zero main-thread tasks `> 50ms` during live crawl bursts)
- **`CLS <= 0.1`** (target `<= 0.02`; `0.00` on font swap, `<Suspense>` resolution, and Page Field updates)
- **FCP `<= 1.8s`**, **TTFB `<= 800ms`**, **Initial DOM `< 1,500` nodes**

### 7.2 Per-Route Client JS Budgets (Gzipped)
- `/` (Intake & Readiness): `<= 135 KB` total (`<= 25 KB` route delta; client islands: `ThemeToggle`, `UrlIntakeForm`)
- `/runs/[id]` (Completed): `<= 145 KB` total (`<= 35 KB` delta; RSC-rendered rows, `next/dynamic` AI diff drawer)
- `/runs/[id]` (Live Crawl): `<= 175 KB` total (`<= 65 KB` delta; lazy-loaded Realtime subscriber only while active)
- `/history`: `<= 140 KB` total | `/share/[token]`: `<= 135 KB` total
- **Server-Only Isolation**: `import "server-only"` on crawler, HTML parser, `axe-core`, Playwright, PSI client, and AI Gateway modules.

### 7.3 Rendering, CSS & Caching Rules
- **Fonts**: `Schibsted_Grotesk` (variable, `latin`) + `IBM_Plex_Mono` (`400`, `500`, `600`, `latin`) via `next/font/google`, `display: "swap"`, `adjustFontFallback: true`, `tabular-nums`, `<= 4` WOFF2 requests (`<= 90 KB` transfer).
- **CSS & Motion**: `box-shadow: none`, static CSS `repeating-linear-gradient` patterns, `120–240ms` compositor-only transitions (`transform`, `opacity`, discrete colors). Update live **Site Core** damage bars using `transform: scaleX(...)` rather than `width`.
- **Page Field & Findings**: Pre-allocated CSS Grid (`repeat(auto-fill, 20px)` + `contain: layout style paint`), Realtime deltas coalesced at `<= 120ms` inside `startTransition`, `React.memo` squares, delegated event handler (no per-square portals), max `500` mounted squares/sheet, and `50` findings/page server pagination (`content-visibility: auto; contain-intrinsic-size: 0 72px`).
- **Suspense Skeletons**: All `<Suspense fallback={...}>` blocks reserve exact resolved `min-height` (`min-h-[260px]` for `SystemReadinessTable`).
- **CI & DevTools Enforcement**: `npx next analyze`, Playwright CDP CWV assertions + `@axe-core/playwright` (`360px` & `1280px`), Lighthouse CI (`Perf >= 90`, `A11y >= 95`), and Chrome DevTools `performance_start_trace` + `performance_analyze_insight` (`LCPBreakdown`, `RenderBlocking`) on Vercel Preview.
