# WebInspect AI — Complete Skill & Tool Inventory (`docs/skill-map.md`)

Verified on disk across `~/.gemini/config/skills`, `~/.gemini/config/plugins/*/skills`, `~/.agents/skills`, and `~/.gemini/antigravity/builtin/skills` on `2026-12-04`.

- **Mounted skills in runtime `<skills>` registry**: **82**
- **Top-level `SKILL.md` directories on disk**: **85** (`2` duplicate installs where `~/.gemini/config/skills` overrides `~/.agents/skills`: `design-taste-frontend`, `find-skills`; plus `3` internal/unmounted builtin skills: `permissioned-github`, `swarm`, `swarm_narrator`).

---

## 1. Purpose Corrections Flagged (Engineering Rule 1)

| Skill | How Described in Prompt | Real Purpose in `SKILL.md` | How WebInspect AI Uses It |
| :--- | :--- | :--- | :--- |
| `find-skills` | List all 82 installed skills | Searches/installs **external** skills from `skills.sh` (`npx skills find` / `npx skills add`), not local inventory | Local inventory built from filesystem + runtime registry; `find-skills` used only if searching `skills.sh` for missing domain skills |
| `is-agentic` | Decide which app steps need an agent vs plain code | Audits a **public URL, domain, or MCP endpoint** for AI-agent readiness (`npx is-agentic <domain> --json`) | Optional Phase 2/4 inspector check on target sites & our deployed preview; agent-vs-code boundary comes from `AGENTS.md` Rule 3 + `ai-architect` |
| `knowledge-update` | Check current official docs before any API or library | Corrects outdated LLM knowledge specifically for **Vercel** platform & points to bundled Next.js / AI SDK docs | Used for Vercel/Next.js/AI SDK; official web docs/MCP `search_docs` used for Supabase, PageSpeed Insights, `axe-core`, HTML parser, Playwright |
| `high-end-visual-design` | Design authority tier 3 | Prescribes glassmorphism, `rounded-[2rem]`, glowing orbs, `800ms+` motion | **Overridden** by **The Inspection Ledger** contract (`2px` radius, `#F4F3EE`/`#121314`, zero glass/blobs, `120–240ms`); retain only GPU-safe animation & mobile collapse rules |

---

## 2. Complete Inventory of All 82 Mounted Skills

| # | Skill | Real Purpose (from `SKILL.md`) | Target Phase | How Used in WebInspect AI | Overlaps / Conflicts |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | `3d-web-experience` | Three.js / React Three Fiber / WebGL 3D scenes | Deferred / None | Not used in v1–v3 | Conflicts with Inspection Ledger flat paper sheet |
| 2 | `a11y-debugging` | Chrome DevTools MCP accessibility tree & Lighthouse a11y audit | Phase 0–5 | Verify keyboard focus, tap targets (`>=44px`), contrast, ARIA | Complements `playwright` + `@axe-core/playwright` |
| 3 | `access-protected-vercel-deployment` | Access SSO/Deployment-Protection Vercel previews (`vercel curl` / OIDC header) | Phase 0–5 | Test protected Vercel Preview URLs in automated checks | None |
| 4 | `agy-customizations` | Antigravity rules, skills, plugins, hooks, MCP discovery reference | Phase 0 | Reference for `AGENTS.md` rule scoping & precedence | Overlaps slightly with `antigravity-guide` |
| 5 | `ai-gateway` | Vercel AI Gateway routing, `provider/model` IDs, BYOK, budgets, OIDC | Phase 3 | Route explainer/grouping/fix-draft LLM calls via AI Gateway | Paired with `ai-sdk` |
| 6 | `ai-sdk` | Vercel AI SDK v7 (`generateText`, `streamText`, structured output, tools) | Phase 3 | Implement deterministic-to-AI explanation & fix-draft endpoints | Pairs with `ai-gateway`; check `node_modules/ai/docs` |
| 7 | `antigravity-guide` | Guide to Antigravity CLI, IDE, 2.0 desktop, Python SDK | Reference | Environment reference only | Overlaps with `agy-customizations` |
| 8 | `auth` | Next.js auth patterns (Clerk, Better Auth, Auth0, Passport) | Phase 1–2 | Reference for `proxy.ts` / protected routes; we use **Supabase Auth** | Prefer `supabase` skill for Supabase Auth specifics |
| 9 | `automation` | Create local Antigravity recurring cron sidecar tasks | Deferred | Not used in app runtime (use `vercel-schedules` for app crons) | Overlaps conceptually with `vercel-schedules` |
| 10 | `bootstrap` | Safe order for Vercel linking, env provisioning, `env pull`, DB setup | Phase 0–1 | Enforce link → provision → env pull → migrate order | Coordinates `vercel-storage` & `env-vars` |
| 11 | `botid` | Vercel BotID route/action bot protection (`initBotId`, `checkBotId`) | Phase 2 / v2 | Optional abuse guard on public scan submission endpoint | Distinct from WAF (`vercel-firewall`) |
| 12 | `brandkit` | Generate brand-guidelines boards & identity mockup images | Deferred | Optional visual branding assets outside core ledger UI | Not for UI layout code |
| 13 | `build-agents` | Default framework guide (`eve`) for building autonomous AI agents | Phase 0 (ADR) | Evaluated in ADR; **not adopted** since WebInspect uses deterministic pipeline + AI explainer | Conflicts with Rule 3 if used to make crawler agentic |
| 14 | `cdn-caching` | Debug Vercel CDN cache hits, ISR/PPR, `x-vercel-cache-reason` | Phase 2–5 | Tune & debug PageSpeed/report cache headers & PPR | Pairs with `runtime-cache` |
| 15 | `chat-sdk` | Multi-platform bots (Slack, Discord, Teams, Telegram) | v3 | Optional Slack/webhook alert bot in v3 | Do not make chat the main UI (Ledger ban) |
| 16 | `chrome-devtools` | Chrome DevTools MCP live inspection, console, network, CSS, screenshots | Phase 0–5 | Mandatory end-of-phase browser/network/style verification | Paired with `playwright` |
| 17 | `client-side-security` | CSP headers (`proxy.ts`/`next.config.ts`) & Page Integrity | Phase 1–4 | Harden CSP so untrusted crawled snippets never execute scripts | Critical for XSS safety on snippet rendering |
| 18 | `conversations` | Local Antigravity `ConversationService` HTTP+JSON automation | Reference | Not used in app code | None |
| 19 | `cookie-debugging` | Inspect HttpOnly cookies, `Set-Cookie`, auth 401/403 via DevTools MCP | Phase 1–4 | Debug Supabase SSR auth session cookies | Pairs with `supabase` |
| 20 | `create-a-backend` | Choose Functions, Services, Daemons, Queues, Workflows, Databases | Phase 0–2 | Backend architecture selection for crawl pipeline | Pairs with `queues`, `workflow`, `vercel-functions` |
| 21 | `custom-metrics` | Emit `metric()` from `@vercel/functions` & query via `vc metrics` | Phase 1–4 | Instrument crawl/PSI/AI latency & error metrics (Pro/Obs+ aware) | Guarded by Hobby plan limit check |
| 22 | `daemons` | Dockerfile background workers (`daemons` in `vercel.json`) | Deferred / Fallback | Evaluated as Playwright worker fallback if Workflow/Sandbox insufficient | Requires container setup; production-only beta |
| 23 | `debug-optimize-lcp` | Diagnose & optimize LCP subparts via Chrome DevTools MCP | Phase 0–5 | Enforce `LCP <= 2.5s` budget during verification | Pairs with `performance-optimizer` |
| 24 | `deployments-cicd` | `vercel deploy`, preview vs prod, rollback, CI checks | Phase 0–5 | Enforce Preview-first deploys; ask before production deploy | Pairs with `vercel-cli` |
| 25 | `design-taste-frontend` | Anti-slop frontend system (v2.5.1, primary tier-1 design authority) | Phase 0–5 | Tier-1 design authority; adapted to **The Inspection Ledger** contract | Overrides `high-end-visual-design`; duplicate copy in `.agents/skills` |
| 26 | `design-taste-frontend-v1` | Legacy v1 of `design-taste-frontend` | None | Superseded by `design-taste-frontend` | Overlaps `design-taste-frontend` |
| 27 | `domains` | Search, register, configure custom domains & DNS on Vercel | v2+ / Launch | Optional custom domain setup when launching | Requires approval (Rule 8: spend money) |
| 28 | `env-vars` | `.env.*` hierarchy, `vercel env pull/add`, Secret vs Config, OIDC | Phase 0–5 | Keep all keys in `.env.local` & Vercel env vars; never commit secrets | Pairs with `bootstrap` |
| 29 | `eve` | `eve` durable agent runtime framework | None | Not adopted (stack is Next.js + AI SDK + Supabase) | Overlaps `build-agents` |
| 30 | `find-skills` | Search/install skills from `skills.sh` (`npx skills find/add`) | Phase 0+ | Check `skills.sh` if a new library skill is needed | Does NOT list local skills; duplicate copy in `.agents/skills` |
| 31 | `flags-sdk` | Feature flags in Next.js (`flag()`, adapters, precompute) | Phase 2–4 | Optional feature gating for v2/v3 rollout features | Pairs with `vercel-flags` |
| 32 | `frontend-expert` | React/TS patterns (Suspense, MUI v7, TanStack Router) | Reference | Keep Suspense/strict TS patterns; ignore MUI v7 & TanStack Router | Conflicts with Tailwind + Next.js App Router stack |
| 33 | `full-output-enforcement` | Ban `// TODO`, `// ...`, truncation, skeleton code | Phase 0–5 | Enforced on all docs & code across every phase | None |
| 34 | `generative_ui` | Render interactive HTML artifacts in chat | Reference | Optional visual walkthrough artifacts in chat only | Not part of app UI |
| 35 | `gpt-taste` | GSAP ScrollTrigger & randomized bento landing-page aesthetic | None | Not used | Conflicts with Inspection Ledger (`120–240ms`, 12-col ledger, no AIDA/GSAP bloat) |
| 36 | `high-end-visual-design` | Agency UI aesthetics (Double-Bezel, `rounded-[2rem]`, glassmorphism, 800ms) | Phase 0–5 (Tier 3) | Tier-3 advisor only; GPU animation & mobile collapse kept | **Conflicts heavily** with Inspection Ledger contract (overridden) |
| 37 | `imagegen-frontend-mobile` | Generate mobile app mockup images | None | Not a mobile app | None |
| 38 | `imagegen-frontend-web` | Generate horizontal marketing section mockup images | None | Not used for Inspection Ledger app screens | Conflicts with code-first Ledger UI |
| 39 | `image-to-code` | Generate section images then code to match | None | Not used | Overlaps `imagegen-frontend-web` |
| 40 | `industrial-brutalist-ui` | Swiss typographic print + raw grid + monospace aesthetics | Phase 1–4 (Advisor) | Helpful secondary typography/grid inspiration; cannot override contract | Subordinated to Tier 1–3 design skills & contract |
| 41 | `inspo` | Curated archive of real production screenshots/palettes via MCP | Reference | Visual reference lookup if needed; contract already locks palette/type | Cannot override Inspection Ledger contract |
| 42 | `is-agentic` | Audit public URL/MCP agent readiness (`is-agentic.com`) | Phase 2–4 | Optional external agent-readiness signal + self-audit of our preview | Misdescribed as architecture-decision tool; clarified above |
| 43 | `knowledge-update` | Vercel platform corrections (2026-10) + Next.js/AI SDK bundled docs | Phase 0–5 | Enforce Fluid Compute / Node.js 26, `vercel.ts`, AI SDK 7, Next 16 docs | Vercel-only; not general docs for PSI/axe-core |
| 44 | `marketplace` | Discover/install Vercel Marketplace add-ons (`vercel integration`) | Phase 0–3 | Evaluate & list Sentry, Resend, Upstash integrations in ADR | Dedicated skills override for DB (`vercel-storage`), Auth, AI |
| 45 | `mcp-app-development` | Build interactive MCP App `ui://` iframes | None | Not building an MCP App in v1 | None |
| 46 | `memory-leak-debugging` | Heap snapshot leak debugging via Chrome DevTools MCP | Phase 1–4 | Debug memory leaks in crawler/Playwright or client Page Field | Requires `--memoryDebugging` flag if used |
| 47 | `microfrontends` | Vercel `@vercel/microfrontends` multi-zone routing | Phase 0 (ADR) | Record decision **not** to split into microfrontends for v1/v2 | Unnecessary complexity for single-team Next.js app |
| 48 | `migrate-agent-settings` | Migrate settings from Claude/Cursor/Codex into an Antigravity plugin | None | Environment utility only | None |
| 49 | `migrate-workflows` | Migrate legacy `.agents/workflows/*.md` to skills | None | Environment utility only | None |
| 50 | `minimalist-ui` | Warm monochrome editorial UI, flat grids, no gradients/shadows | Phase 1–4 (Advisor) | Closely aligns with Paper `#F4F3EE` editorial aesthetic | Subordinated to Inspection Ledger contract |
| 51 | `offload-to-sandbox` | Offload heavy tests/builds to Vercel Sandboxes | Phase 2–4 | Optional CI/heavy Playwright test offload (respecting Hobby 45m/5hr limits) | Pairs with `vercel-sandbox` |
| 52 | `playwright` | `@playwright/mcp` browser interaction, network, screenshots | Phase 0–5 | End-to-end UI + `@axe-core/playwright` verification & crawler tests | Overlaps `chrome-devtools` for browser checks (use both as required) |
| 53 | `plugin` | Manage/create Antigravity plugins | Reference | Environment plugin management only | None |
| 54 | `queues` | Vercel Queues (`@vercel/queue`, `queue/v2beta` triggers) | Phase 1–2 | Buffer crawl jobs / page-check fan-out with retries | Overlaps with `workflow` (use Queues for buffering, Workflow for orchestration) |
| 55 | `react-best-practices` | 70 React/Next.js performance rules (waterfalls, bundle, RSC, re-renders) | Phase 1–5 | Enforce RSC-first architecture, bundle limits, zero waterfalls | Pairs with `performance-optimizer` |
| 56 | `redesign-existing-projects` | Upgrade existing site design without breaking features | Phase 4+ | Polish existing Inspection Ledger views before final release | Subordinated to Inspection Ledger contract |
| 57 | `routing-middleware` | Request interception (`proxy.ts` / routing middleware) | Phase 1–2 | Maintain Supabase SSR `src/proxy.ts` session refresh & security headers | Never use deprecated Edge runtime |
| 58 | `runtime-cache` | Vercel ephemeral per-region runtime cache API with tags | Phase 2–3 | Cache PageSpeed Insights & repeated HTML/rule metadata short-term | Pairs with `cdn-caching` |
| 59 | `run-workflow` | Python `run_workflow` script to orchestrate many subagents | Phase 1–4 | Optional multi-module review/audit orchestration | Distinct from Vercel `workflow` SDK! |
| 60 | `stitch-design-taste` | Generate `DESIGN.md` for Google Stitch | Reference | Not using Stitch generation; contract is in `docs/design-contract.md` | None |
| 61 | `supabase` | Supabase DB, Auth, Storage, Realtime, RLS, `@supabase/ssr` | Phase 0–5 | Core backend guide: `getClaims()`, RLS policies, Storage, Realtime | Always check `supabase.com/changelog.md` & `search_docs` |
| 62 | `supabase-postgres-best-practices` | Postgres schema, indexes, RLS perf, connection pooling | Phase 1–4 | Mandatory before writing any SQL migration or RLS policy | Pairs with `supabase` |
| 63 | `swarm_monitor` | Internal stall monitor for active `/swarm` sessions | Phase 1+ (Swarm) | Loaded only by monitor worker during `/swarm` | Do not load manually |
| 64 | `swarm_pane` | Swarm Overview plan/screenshot writer for coordinator | Phase 1+ (Swarm) | Loaded only by coordinator during `/swarm` | Do not load manually outside `/swarm` |
| 65 | `troubleshooting` | Troubleshoot Chrome DevTools MCP connection/target failures | Phase 0–5 | Fallback diagnostic if `chrome-devtools` MCP fails | None |
| 66 | `ui-plugin-navigation` | Surface `sidecar://` pills for UI plugin panels | Reference | Environment UI utility only | None |
| 67 | `uiux-designer` | Searchable UX patterns, palettes, font pairings, a11y rules | Phase 0–5 (Tier 2) | Tier-2 design advisor for accessibility & component UX | Overridden wherever it conflicts with contract or Tier 1 |
| 68 | `vercel-agent` | Vercel dashboard/Slack AI code & security review | Reference | Optional repo/PR review integration on Vercel | None |
| 69 | `vercel-cli` | Vercel CLI (`deploy`, `env`, `logs`, `metrics`, `flags`) | Phase 0–5 | Manage previews, pull env vars, inspect runtime logs | Pairs with `deployments-cicd` |
| 70 | `vercel-connect` | Scoped OAuth/API-key credential brokering (`@vercel/connect`) | v3 | Optional user-connected GSC / analytics integrations in v3 | Not needed in v1 |
| 71 | `vercel-firewall` | WAF, IP block, rate limits, bot rules (`vercel firewall`) | Phase 4 | Protect public `/api/inspect` routes from abuse/DDoS | Pairs with `botid` |
| 72 | `vercel-flags` | Vercel Flags CLI, rollouts, A/B experiments | Phase 2–4 | Plan/manage feature flags if gradual rollouts are added | Pairs with `flags-sdk` |
| 73 | `vercel-functions` | Node.js/Bun/Python Fluid Compute, 300s default, 5 GB bundles | Phase 1–4 | Configure crawler & analyzer API route limits (`maxDuration`, 4.5MB body cap) | Never use Edge runtime |
| 74 | `vercel-sandbox` | Ephemeral Firecracker microVMs (`@vercel/sandbox`) | Phase 2–3 | Isolated Playwright + `axe-core` execution against untrusted target sites | Hobby 45m / 5 CPU-hr cap; requires fallback |
| 75 | `vercel-schedules` | Static & dynamic scheduled jobs (`schedules` in config, `@vercel/schedules`) | v2 (Phase 4) | Scheduled recurring site re-inspections & history monitoring | Replaces legacy `crons` |
| 76 | `vercel-services` | Multiple frontends/backends in one Vercel project (`services`) | Phase 2 (Optional) | Optional separate Playwright/crawler service if monolith hits limits | Evaluated vs Vercel Sandbox / external worker |
| 77 | `vercel-storage` | Vercel Blob, Global Config, Marketplace DBs (Neon, Upstash) | Phase 2–3 | Reference if adding Upstash Redis rate-limiter or Blob overflow | Primary DB/Storage is **Supabase** per stack rule |
| 78 | `vercel-tracing` | `@vercel/otel` OpenTelemetry spans & `vercel traces` | Phase 3–4 | Trace crawl → PSI → scoring → AI explainer bottlenecks | Pairs with `custom-metrics` |
| 79 | `verification` | End-to-end user-story verification (browser → API → data → UI) | Phase 0–5 | Mandatory end-of-phase full-story gate with evidence | Complements Playwright + DevTools |
| 80 | `workflow` | Durable multi-step workflows (`"use workflow"`, `"use step"`) | Phase 1–3 | Crash-safe crawl → analyze → score → explain pipeline orchestration | Hobby 50k events/mo limit; pairs with `queues` |
| 81 | `design-taste-frontend` *(duplicate)* | Duplicate install in `~/.agents/skills/` overridden by `~/.gemini/config/skills/` | — | Overridden by #25 (`~/.gemini/config/skills` higher priority) | Duplicate path (`v2.5.1` wins) |
| 82 | `find-skills` *(duplicate)* | Duplicate install in `~/.agents/skills/` overridden by `~/.gemini/config/skills/` | — | Overridden by #30 (`~/.gemini/config/skills` higher priority) | Duplicate path |

> **Note on Count Reconciliation**: The runtime `<skills>` mount exposes **82** entries (matching the user's count). On disk there are **85** top-level `SKILL.md` directories: 80 unique mounted skills + 2 shadowed duplicates (`design-taste-frontend`, `find-skills` in `~/.agents/skills/`) + 3 unmounted internal builtin skills (`permissioned-github`, `swarm`, `swarm_narrator`).

---

## 3. Summary of Overlaps & Conflicts

1. **Design System Conflicts**: `high-end-visual-design`, `gpt-taste`, `3d-web-experience`, `imagegen-frontend-*`, and `frontend-expert` (MUI v7) conflict with **The Inspection Ledger** contract (`#F4F3EE`/`#121314`, `2px` radius, no gradients/glass/shadows/3D/chat UI). **Resolution**: `AGENTS.md` Design Contract overrides all skills; skill authority order is `design-taste-frontend` → `uiux-designer` → `high-end-visual-design`.
2. **Orchestration Name Collision (`workflow` vs `run-workflow`)**: `workflow` is the **Vercel Workflow SDK** for app runtime durability; `run-workflow` is Antigravity's **Python subagent fan-out tool** for coding tasks.
3. **Browser Verification Overlap (`playwright` vs `chrome-devtools`)**: Both automate Chromium; **Resolution**: Use `@playwright/test` + `@axe-core/playwright` for repeatable regression suites and `chrome-devtools` MCP for live console, network, CSS cascade, LCP trace, and accessibility-tree audits.
4. **Storage/Auth Overlap (`supabase` vs `vercel-storage`/`auth`)**: Stack locks **Supabase** for Postgres, Auth, Storage, Realtime, and RLS; `vercel-storage` is only consulted if adding Upstash Redis for rate limiting.
