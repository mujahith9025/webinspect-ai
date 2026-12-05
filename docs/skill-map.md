# WebInspect AI — Complete Skill & Tool Inventory (`docs/skill-map.md`)

Verified on disk across `~/.gemini/config/skills`, `~/.gemini/config/plugins/*/skills`, `~/.gemini/antigravity/builtin/skills`, and `~/.agents/skills` on `2026-12-05` (refreshed for Version 3, Phase 15 Preflight after Version 2.0 release `dpl_DbduKfhKDnrtCHGCV8mEC2Hz7Rr5`).

- **Mounted skills in runtime `<skills>` registry**: **82**
- **Non-`upstream` `SKILL.md` directories on disk**: **85** (`80` unique mounted skills + `2` shadowed duplicates in `~/.agents/skills/`: `design-taste-frontend`, `find-skills` + `3` internal/unmounted builtin skills: `native_swarm`, `permissioned-github`, `swarm_narrator`; excluding internal `vercel-plugin/skills/*/upstream/SKILL.md` mirrors).

---

## 1. Purpose Corrections Flagged (Engineering Rule 1)

| Skill | How Described in Prompt | Real Purpose in `SKILL.md` | How WebInspect AI Uses It |
| :--- | :--- | :--- | :--- |
| `find-skills` | Refresh inventory of installed skills | Searches/installs **external** skills from `skills.sh` (`npx skills find` / `npx skills add`), not local filesystem inventory | Local inventory built from disk + `<skills>` registry; `find-skills` queried `skills.sh` for external evaluation candidates below |
| `is-agentic` | Decide if an agent framework (`eve`) is needed | Audits a **public URL, domain, or MCP endpoint** for AI-agent readiness (`0–100` score via CLI/API/MCP) | Audited `webinspect-ai.vercel.app` (`score: 68`); backend framework choice comes from `eve/SKILL.md` ("Do not use for... established non-eve stacks") + `ai-sdk` |
| `knowledge-update` | Check current official docs before any API or library | Corrects outdated LLM knowledge specifically for **Vercel** platform (Node 26, Fluid Compute, AI SDK 7, AI Gateway, Chat SDK, Schedules) | Used for Vercel/Next.js/AI SDK/Chat SDK; Supabase `search_docs` & official web docs used for Postgres RLS & third-party specs |
| `high-end-visual-design` | Design authority tier 3 | Prescribes glassmorphism, `rounded-[2rem]`, glowing orbs, `800ms+` motion | **Overridden** by **The Inspection Ledger** contract (`2px` radius, `#F4F3EE`/`#121314`, zero glass/blobs, `120–240ms`) |

---

## 2. Complete Inventory of All 85 On-Disk Skills (82 Mounted + 3 Internal)

| # | Skill | Real Purpose (from `SKILL.md`) | Target Phase | How Used in WebInspect AI | Overlaps / Conflicts |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `3d-web-experience` | Three.js / React Three Fiber / WebGL 3D scenes | Phase 6, 12 (Evaluated) | Optional ambient Three.js depth visual (respects reduced motion; skipped on Site Structure Map where 2D blueprint tested clearer) | Conflicts if overused vs flat Inspection Ledger aesthetic |
| 2 | `a11y-debugging` | Chrome DevTools MCP accessibility tree & Lighthouse a11y audit | Phase 0–15+ | Verify WCAG 2.2 AA contrast, tap targets (`>=44px`), keyboard nav across V1, V2, and Phase 15 Enquiry Sheet | Complements `@axe-core/playwright` |
| 3 | `access-protected-vercel-deployment` | Access SSO/Deployment-Protection Vercel previews (`vercel curl` / OIDC) | Phase 0–15+ | Test protected Vercel Preview URLs (`*.vercel.app`) without bypassing auth | None |
| 4 | `agy-customizations` | Antigravity rules, skills, plugins, hooks, MCP discovery reference | Phase 0+ | Reference for `AGENTS.md` rule scoping & precedence | Overlaps slightly with `antigravity-guide` |
| 5 | `ai-gateway` | Vercel AI Gateway routing, `provider/model` IDs, BYOK, budgets, ZDR | Phase 7, 11, 15 | Route grounded explanations, fix drafts, optional issue rewrites & Phase 15 Ask Your Audit tool loops | Paired with `ai-sdk` |
| 6 | `ai-sdk` | Vercel AI SDK 7 (`generateText`, `streamText`, `ToolLoopAgent`, `Output`) | Phase 7, 11, 15 | Grounded AI margin notes, fix drafts, and Phase 15 read-only tool loop with citations | Verify APIs against `node_modules/ai/docs/` |
| 7 | `antigravity-guide` | Guide to Antigravity CLI, IDE, 2.0 desktop, Python SDK | Reference | Environment reference only | Overlaps `agy-customizations` |
| 8 | `auth` | Next.js auth patterns (Clerk, Better Auth, Auth0, Passport) | Phase 2–15 | Reference for `proxy.ts` protected routes; primary user auth is **Supabase Auth** | Prefer `supabase` for Supabase Auth |
| 9 | `automation` | Create local Antigravity recurring cron sidecar tasks | Deferred | Not used in app runtime (`vercel-schedules` runs app schedules) | Conceptually overlaps `vercel-schedules` |
| 10 | `bootstrap` | Safe order for Vercel linking, env provisioning, `env pull`, DB setup | Phase 0–2 | Enforce link → provision → env pull → migrate order | Coordinates `env-vars` & `vercel-storage` |
| 11 | `botid` | Vercel BotID route/action bot protection (`initBotId`, `checkBotId`) | Phase 8, 14–15 | Abuse protection on guest intake, AI explain, and Phase 15 enquiry endpoints | Distinct from WAF (`vercel-firewall`) |
| 12 | `brandkit` | Generate brand-guidelines boards & 1200x630 editorial identity assets | Phase 9, 13 | Generated Inspection Ledger `og-ledger.png` social card & logo system | Not for app UI layout code |
| 13 | `build-agents` | Default agent guide (`eve` framework) | Phase 0, 15 | Re-evaluated in Phase 15: **AI SDK 7 `ToolLoopAgent` chosen over `eve`** because codebase is an established Next.js + Supabase stack | Defer `eve` unless standalone agent daemon needed |
| 14 | `cdn-caching` | Debug Vercel CDN cache hits, ISR/PPR, `x-vercel-cache-reason` | Phase 5, 12, 14 | Tune CDN & Cache Components headers (`/pages/[slug]`, `/issues`, static assets) | Pairs with `runtime-cache` |
| 15 | `chat-sdk` | Multi-platform bots (`chat` + `@chat-adapter/slack`, `@chat-adapter/discord`, Teams) | Phase 10, 15 | Phase 10 notification alerts + Phase 15 optional team-chat Ask Your Audit access using same RLS permissions | Never use chat bubbles as main web UI |
| 16 | `chrome-devtools` | Chrome DevTools MCP live inspection, console, network, CSS, screenshots | Phase 0–15+ | End-of-phase console/network/style/CSP checks & screenshots | Paired with `playwright` |
| 17 | `client-side-security` | CSP headers (`proxy.ts`/`next.config.ts`) & Page Integrity | Phase 8, 11, 14–15 | Enforces CSP, `X-Frame-Options: DENY`, `nosniff`, HTML escaping for crawled snippets & AI citations | Critical XSS safeguard |
| 18 | `conversations` | Local Antigravity `ConversationService` HTTP+JSON automation | Reference | Environment utility only | None |
| 19 | `cookie-debugging` | Inspect HttpOnly cookies, `Set-Cookie`, auth 401/403 via DevTools | Phase 2–15 | Debug Supabase SSR session cookies & signed `wi_guest_token` | Pairs with `supabase` |
| 20 | `create-a-backend` | Choose Functions, Services, Daemons, Queues, Workflows, Databases | Phase 3, 11, 13, 15 | Architecture selection for crawler workers, queue consumers, and AI enquiry endpoints | Pairs with `vercel-functions`, `queues`, `workflow` |
| 21 | `custom-metrics` | Emit `metric()` from `@vercel/functions` & query via `vc metrics` | Phase 9–10, 14–15 | Emits audit, queue, delivery, GitHub export & Phase 15 enquiry latency/cost metrics (`>= 3.9.0` installed) | Dashboard `vc metrics` requires Pro Observability+ |
| 22 | `daemons` | Dockerfile background workers (`daemons` in `vercel.json`) | Phase 10 (Evaluated) | Evaluated for scheduled/browser crawls; Queue consumers + Sandbox cover current Hobby needs | Requires container & Pro-tier daemon quota |
| 23 | `debug-optimize-lcp` | Diagnose & optimize LCP subparts via Chrome DevTools MCP | Phase 8, 12, 14 | Enforce `LCP <= 2.5s` budget across Overview & Site Map | Pairs with `performance-optimizer` |
| 24 | `deployments-cicd` | `vercel deploy`, preview vs prod, `vercel rollback`, CI workflows | Phase 0–15+ | Preview-first pipeline, N-1 deployment rollback verification | Pairs with `vercel-cli` |
| 25 | `design-taste-frontend` | Anti-slop frontend system (v2.5.1, tier-1 design authority) | Phase 0–15+ | Tier-1 authority adapted to **The Inspection Ledger** contract | Overrides `high-end-visual-design`; duplicate in `.agents` |
| 26 | `design-taste-frontend-v1` | Legacy v1 of `design-taste-frontend` | None | Superseded by #25 | Overlaps #25 |
| 27 | `domains` | Search, register, configure custom domains & DNS on Vercel | Deferred | Domain checklist documented in runbook (`webinspect-ai.vercel.app`) | Requires user approval (spend money) |
| 28 | `env-vars` | `.env.*` hierarchy, `vercel env pull/add`, Secret vs Config, OIDC | Phase 0–15+ | Keep secrets server-only (`FLAGS`, `TOKEN_ENCRYPTION_KEY`, `AI_GATEWAY_API_KEY`, etc.) | Pairs with `bootstrap` |
| 29 | `eve` | `eve` filesystem-first durable AI agent framework | Phase 15 (Evaluated) | Evaluated per Phase 15 Feature 9: **not adopted** per `eve` skill ("Do not use for... established non-eve stacks") | Overlaps `build-agents` & `ai-sdk` |
| 30 | `find-skills` | Search/install external skills from `skills.sh` (`npx skills find/add`) | Phase 0, 10, 15 | Audited `skills.sh` for eval/AI skills; refreshed `docs/skill-map.md` (duplicate path in `.agents`) | Does NOT replace local filesystem scan |
| 31 | `flags-sdk` | Feature flags in Next.js (`flag()`, `identify()`, `vercelAdapter`) | Phase 10–15+ | Controls V2 staged rollout (`Stage 1 -> 2 -> 3`) and Phase 15 `ask-your-audit-enabled` flag | Pairs with `vercel-flags` |
| 32 | `frontend-expert` | React/TS patterns (`Suspense`, strict TS, lazy loading, performance) | Phase 6–15 | Use strict TypeScript & Suspense streaming patterns cleanly (ignore MUI v7/TanStack Router portions) | Conflicts with Tailwind + Next.js App Router |
| 33 | `full-output-enforcement` | Ban `// TODO`, `// ...`, truncation, skeleton code | Phase 0–15+ | Enforced on every file across Phases 0–15 | None |
| 34 | `generative_ui` | Render interactive HTML widgets inside agent chat | Reference | Environment chat widget helper only | Not part of app code |
| 35 | `gpt-taste` | GSAP ScrollTrigger & randomized bento landing-page aesthetic | None | Not used | Conflicts with Inspection Ledger (`120–240ms`, 12-col ledger) |
| 36 | `high-end-visual-design` | Agency UI aesthetics (Double-Bezel, `rounded-[2rem]`, glass, 800ms) | Phase 0–14 (Tier 3) | Tier-3 advisor only (`backdrop` / `2rem` rejected by Design Contract) | Conflicts with Design Contract |
| 37 | `imagegen-frontend-mobile` | Generate mobile app mockup images | Phase 10 | Generated mobile mockups for Sheet 13 Schedules & Sheet 14 Alerts Logbook prior to coding | Design-phase mockup tool |
| 38 | `imagegen-frontend-web` | Generate horizontal web section mockup images | None | Not needed (Inspection Ledger uses code-first ruled sheets) | Conflicts with Inspection Ledger |
| 39 | `image-to-code` | Generate section comps then implement HTML/CSS | Phase 12 (Ref) | Referenced for clean blueprint spacing discipline on Site Structure Map | Subordinated to Design Contract |
| 40 | `industrial-brutalist-ui` | Swiss typographic print + rigid monospace grid | Phase 1–15 (Advisor) | Aligns with Inspection Ledger ruled matrices & monospace tabular columns | Subordinated to contract & Tier 1 |
| 41 | `inspo` | Curated archive of real production design patterns via MCP | Phase 12 (Ref) | Typographic & layout reference; palette remains strictly locked to Paper/Carbon | Cannot override Design Contract |
| 42 | `is-agentic` | Audit public URL/MCP agent readiness (`is-agentic.com`, 0–100 score) | Phase 13, 15 | Audited `webinspect-ai.vercel.app` (`68/100`); confirms internal Phase 15 query tool doesn't require `eve` | Read-only external scanner |
| 43 | `knowledge-update` | Vercel platform updates + `node_modules/next/dist/docs` & `node_modules/ai/docs` | Phase 0–15+ | Enforces Node 26, Fluid Compute SSE streaming, AI SDK 7 (`ToolLoopAgent`), Vercel Schedules & Custom Metrics | Vercel-platform specific |
| 44 | `marketplace` | Discover/install Vercel Marketplace integrations | Phase 0–11 | Evaluated Resend, Upstash, Sentry integrations | Dedicated storage/auth skills take precedence |
| 45 | `mcp-app-development` | Build interactive MCP App `ui://` iframes | Future (v3+) | Reserved if WebInspect exposes an interactive MCP App later | None |
| 46 | `memory-leak-debugging` | Heap snapshots (`compare_heapsnapshots`) & leak analysis via Chrome DevTools | Phase 12, 14–15 | Required in Phase 15 DONE WHEN: prove zero heap/DOM node growth over long multi-question enquiry sessions | Requires Chrome DevTools MCP |
| 47 | `microfrontends` | `@vercel/microfrontends` multi-zone routing | Deferred | Single Next.js 16 monolith fits project scope cleanly | Unnecessary overhead |
| 48 | `migrate-agent-settings` | Migrate agent settings from other tools into Antigravity | None | Environment utility only | None |
| 49 | `migrate-workflows` | Migrate legacy workflows to modern skills | None | Environment utility only | None |
| 50 | `minimalist-ui` | Warm monochrome editorial UI, flat grids, zero shadows/gradients | Phase 1–15 | Closely matches `#F4F3EE` Inspection Ledger & Enquiry Sheet design | Subordinated to Design Contract |
| 51 | `offload-to-sandbox` | Offload heavy tests/builds to Vercel Sandboxes | Phase 12 (Ref) | Optional heavy Playwright test offloading (respecting Hobby quota) | Pairs with `vercel-sandbox` |
| 52 | `playwright` | Cross-browser E2E + `@axe-core/playwright` verification | Phase 0–15+ | Automated E2E regression across V1, V2, and Phase 15 Ask Your Audit (Chromium + Firefox) | Overlaps `chrome-devtools` |
| 53 | `plugin` | Manage/create Antigravity plugins | Reference | Environment utility only | None |
| 54 | `queues` | Vercel Queues (`@vercel/queue`, `queue/v2beta` triggers) | Phase 3, 10–15 | Buffers scheduled audit ticks & alert deliveries cleanly | Pairs with `vercel-schedules` |
| 55 | `react-best-practices` | 70 React/Next.js performance rules (waterfalls, bundle, re-renders) | Phase 1–15+ | Enforces zero request waterfalls, bounded state, and no effect loops in Enquiry Sheet | Pairs with `memory-leak-debugging` |
| 56 | `redesign-existing-projects` | Audit & polish existing UI screens removing generic AI artifacts | Phase 14–15 | Audited V2 components in Phase 14 (removed dot badges in favor of square ledger marks) | Subordinated to Design Contract |
| 57 | `routing-middleware` | Request interception (`src/proxy.ts`) | Phase 2–15 | Session verification, protected `/api/*` 401 fail-closed gating, CSP & security headers | Never use Edge runtime |
| 58 | `runtime-cache` | Vercel ephemeral per-region runtime cache (`getCache` with tags) | Phase 5, 12–15 | Short-TTL caching for PSI lookups, audit snapshots, and repeated Phase 15 read-only tool queries | Never cross-contaminate RLS tenants (key by `userId:auditId`) |
| 59 | `run-workflow` | Python `run_workflow` script orchestrating subagents | Reference | Agent coding workflow tool | Distinct from Vercel `workflow` SDK |
| 60 | `stitch-design-taste` | Generate `DESIGN.md` for Google Stitch | Reference | Contract already locked in `docs/design-contract.md` | None |
| 61 | `supabase` | Supabase DB, Auth, Storage, Realtime, RLS, `@supabase/ssr` | Phase 0–15+ | Primary DB + Auth + Realtime + RLS on every V1/V2/Phase 15 query & table | Check `search_docs` before schema edits |
| 62 | `supabase-postgres-best-practices` | Postgres indexes, parameterized queries, RLS perf (`(select auth.uid())`) | Phase 2–15+ | Mandatory before authoring `audit_enquiries` schema, indexes, or RPCs | Pairs with `supabase` |
| 63 | `swarm_monitor` | Internal stall monitor during active `/swarm` sessions | Swarm Only | Loaded only inside `/swarm` runs | Do not load manually |
| 64 | `swarm_pane` | Swarm UI Overview status writer | Swarm Only | Loaded only by `/swarm` coordinator | Do not load manually |
| 65 | `troubleshooting` | Troubleshoot Chrome DevTools MCP connection/target failures | Phase 0–15+ | Diagnostic fallback for Chrome DevTools MCP | None |
| 66 | `ui-plugin-navigation` | Surface `sidecar://` pills for UI plugin panels | Reference | Environment UI helper | None |
| 67 | `uiux-designer` | Searchable UX patterns, font pairings, accessibility checklists | Phase 0–15+ (Tier 2) | Tier-2 advisor for Enquiry Sheet form layout, accessible disclosure & keyboard parity | Subordinated to Design Contract & Tier 1 |
| 68 | `vercel-agent` | Vercel dashboard/Slack PR & incident investigation | Phase 14 | Documented in runbook (Observability+/Agent features require Pro) | None |
| 69 | `vercel-cli` | Vercel CLI (`deploy`, `env`, `logs`, `metrics`, `flags`, `rollback`) | Phase 0–15+ | Manage Preview/Prod deployments, rollback verification & flag state | Pairs with `deployments-cicd` |
| 70 | `vercel-connect` | Scoped OAuth/bot credentials (`@vercel/connect`) | Phase 10, 15 | Broker Slack/Discord bot credentials for Phase 10 delivery & Phase 15 chat enquiry replies | Verify identity maps to Supabase `user_id` |
| 71 | `vercel-firewall` | WAF rules, IP blocking, managed rulesets, rate limiting | Phase 8, 14–15 | Platform defense + abuse rate limits protecting AI & audit routes | Pairs with `botid` |
| 72 | `vercel-flags` | Vercel Flags rollout staging, entity targeting & lifecycle | Phase 10–15+ | Executed 3-stage rollout for V2 (`me -> test users -> everyone`); will manage `ask-your-audit-enabled` | Pairs with `flags-sdk` |
| 73 | `vercel-functions` | Node.js 26 Fluid Compute, streaming SSE, 300s default, 4.5MB payload | Phase 1–15+ | Streaming `streamText` Enquiry answers over Node.js Fluid Compute (never Edge runtime) | Pairs with `knowledge-update` |
| 74 | `vercel-sandbox` | Ephemeral Firecracker microVMs (`@vercel/sandbox`) | Phase 3–8 | Isolated headless browser rendering & axe-core telemetry against untrusted sites | Hobby quota caps; fallback to local Playwright |
| 75 | `vercel-schedules` | Scheduled functions/queues (`schedules` in `vercel.json`, `@vercel/schedules`) | Phase 10 | Dispatches recurring audit ticks (`0,15,30,45 * * * *` `Asia/Kolkata`) | Replaces legacy `crons` |
| 76 | `vercel-services` | Multi-service composition in one Vercel project | Deferred | Evaluated in Phase 0; monolith handles current workload cleanly | Unnecessary overhead |
| 77 | `vercel-storage` | Vercel Blob, Global Config, Marketplace KV/Redis | Phase 8, 14 | Reference for cache/rate-limit stores if scaling beyond Supabase + Runtime Cache | Primary store remains Supabase |
| 78 | `vercel-tracing` | `@vercel/otel` OpenTelemetry spans & `vercel traces` | Phase 9, 14–15 | Wrap Phase 15 Ask Your Audit tool calls & stream loops in OpenTelemetry spans | Pairs with `custom-metrics` |
| 79 | `verification` | Full-story end-to-end verification (UI → API → DB → UI) | Phase 0–15+ | Mandatory release gate before concluding any phase | Complements Playwright & DevTools |
| 80 | `workflow` | Durable multi-step workflows (`WorkflowAgent`, `@vercel/workflow`) | Phase 3, 10 | Durable multi-step orchestration where crash recovery spans minutes | Avoid for low-latency interactive Phase 15 Q&A |
| 81 | `design-taste-frontend` *(dup)* | Shadowed copy in `~/.agents/skills/` | — | Overridden by #25 (`~/.gemini/config/skills/` takes precedence) | Duplicate path |
| 82 | `find-skills` *(dup)* | Shadowed copy in `~/.agents/skills/` | — | Overridden by #30 (`~/.gemini/config/skills/` takes precedence) | Duplicate path |
| 83 | `native_swarm` *(internal)* | Builtin Antigravity Swarm coordinator (`name: swarm`) | Swarm Only | Handles `/swarm` parallel worker orchestration; do not invoke unprompted | Unmounted from `<skills>` list |
| 84 | `permissioned-github` *(internal)* | Builtin `gh` CLI / git interaction rules | GitHub Only | Enforces HTTPS git / explicit permission checks in restricted sandboxes | Unmounted from `<skills>` list |
| 85 | `swarm_narrator` *(internal)* | Builtin Swarm Overview state file writer | Swarm Only | Internal worker role during `/swarm` sessions | Unmounted from `<skills>` list |

---

## 3. Unlisted Installed Skills Recommended for Phase 15 (Ask Your Audit)

The user's Phase 15 prompt listed 15 skills (`find-skills`, `knowledge-update`, `is-agentic`, `ai-sdk`, `ai-gateway`, `build-agents`, `eve`, `chat-sdk`, `vercel-connect`, `vercel-functions`, `runtime-cache`, `memory-leak-debugging`, `uiux-designer`, `verification`, `full-output-enforcement`). The following **already-installed** skills add direct value cleanly and will be loaded before their respective steps:

| Installed Skill | Where It Helps in Phase 15 |
| :--- | :--- |
| **`supabase` + `supabase-postgres-best-practices`** | Design `audit_enquiries` (saved questions + history + delete cascade), parameterized fixed read-only RPCs/queries, and strict RLS (`(select auth.uid()) = user_id`) so cross-user access tests fail closed. |
| **`design-taste-frontend` + `minimalist-ui`** | Enforces the **Enquiry Sheet** aesthetic (`2px` rules, question heading + numbered answer entry + margin evidence, Paper/Carbon parity, zero chat bubbles/avatars/sparkles). |
| **`a11y-debugging` + `playwright`** | Proves WCAG 2.2 AA contrast, keyboard navigation, and mobile `360px`–`1920px` integrity across the Enquiry Sheet and Action Draft confirmation controls. |
| **`flags-sdk` + `vercel-flags`** | Gates Phase 15 behind an `ask-your-audit-enabled` Vercel Flag cleanly from launch (staged rollout support). |
| **`custom-metrics` + `vercel-tracing`** | Records `ai.enquiry.count`, `ai.enquiry.duration_ms`, and `ai.enquiry.cost_usd` with `@vercel/functions` `metric()` and OTel spans. |
| **`client-side-security` + `react-best-practices`** | Escapes cited untrusted snippets inside Enquiry answers/drafts and bounds streaming/state updates to eliminate memory growth over long sessions. |

---

## 4. `find-skills` (`skills.sh`) External Candidates Evaluated (Optional — Do Not Auto-Install)

Searching `skills.sh` via `npx skills find "evals"` surfaced high-adoption evaluation methodology skills (all optional — zero third-party installs required because `vitest` + `ai-sdk` handle our 50-question deterministic/live eval harness natively):
- `vercel/eve@eve` (8.2K installs) — already installed locally (#29); **not adopted** per `eve/SKILL.md` rule for established non-eve stacks.
- `langchain-ai/langchain-skills@eval-engineering` (6.4K installs) / `getsentry/vitest-evals@vitest-evals` (100 installs) — reference methodology for offline/CI eval datasets; WebInspect AI already uses Vitest cleanly (`tests/ai/evaluation.test.ts`).

---

## 5. Architecture & Conflict Resolutions

1. **Agent Framework Decision (`eve` vs `ai-sdk` `ToolLoopAgent`)**:
   - `npx is-agentic webinspect-ai.vercel.app --json` scored **`68/100`** (flagging public `/sitemap.xml`, homepage JSON-LD, and `Accept: text/markdown` negotiation — external web discoverability signals, not internal backend framework needs).
   - `eve/SKILL.md` explicitly states: *"Do not use for incidental agent mentions, generic agent-building prompts, or established non-eve stacks unless the user asks for comparison or migration."*
   - Therefore Phase 15 uses **AI SDK 7 (`ai@7.1.1`) `ToolLoopAgent` + `streamText` (`createUIMessageStreamResponse` / `createTextStreamResponse`)** on **Node.js 26 Fluid Compute** with **4 fixed read-only typed tools** (`findings`, `pages`, `scores`, `comparisons`), backed by **Supabase RLS**, **Vercel Runtime Cache (`getCache`)**, **Vercel AI Gateway**, and optional **Chat SDK (`chat` + `@vercel/connect`)** — avoiding duplicate runtimes and preserving single-stack simplicity.
2. **Design System Precedence**: `AGENTS.md` / `docs/design-contract.md` > `design-taste-frontend` > `uiux-designer` > `high-end-visual-design`. Chat bubbles, avatars, and sparkles remain strictly banned.
