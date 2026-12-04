# WebInspect AI — Product Requirements Document (`docs/PRD.md`)

## 1. Product Vision & Goal

WebInspect AI is a deterministic-first website quality inspection system presented as **The Inspection Ledger**. A user enters a URL; the system validates it against SSRF/security rules, crawls the site safely, inspects **SEO**, **Performance**, **Accessibility**, **Links**, **Images**, and **Content**, computes weighted scores with concrete selector/snippet evidence, ranks what to fix first, uses AI strictly to explain, cluster, and draft concrete fixes, and persists reports and longitudinal history.

---

## 2. Target Users & Personas

| # | Persona | Primary Goal | Key Pain Points Today | How WebInspect AI Serves Them |
| :--- | :--- | :--- | :--- | :--- |
| 1 | **Website Owners** (founders, small business, indie makers) | Know if their live site is broken, slow, inaccessible, or invisible to search without learning DevTools | Generic "AI audit" tools invent scores or overwhelm with 200 raw warnings without telling what to fix first | Plain-language prioritized fix list ranked by impact vs effort, 6-layer **Site Core** health overview, and honest `"not measured"` states |
| 2 | **Web Developers** | Catch broken links, missing alt/meta tags, WCAG 2.2 AA violations, and CWV regressions before or after shipping | Jumping between Lighthouse, axe DevTools, link checkers, and grep for exact DOM selectors | Exact `ruleId`, `selector`, `snippet`, and `evidence` per finding, plus AI-drafted HTML/JSX/CSS patches anchored to deterministic findings |
| 3 | **SEO Professionals** | Audit crawlability, canonicals, titles, descriptions, heading hierarchy, structured markup, and internal link integrity across pages | Single-URL tools miss site-wide broken links, orphan/redirect chains, and multi-page duplication | Safe multi-page crawl mapped live in **Page Field**, deterministic SEO + Link rules, and historical score diffs across releases |
| 4 | **Digital Agencies** | Deliver credible, evidence-backed quality audits and ongoing client site checkups without manual spreadsheet assembly | Clients distrust opaque scores; exporting clean technical + executive summaries takes hours | Shareable read-only Ledger reports, prioritized client-ready Margin Notes explanations, and multi-site inspection history |
| 5 | **E-Commerce Teams** | Keep category, product, and checkout-entry pages fast (`LCP`/`INP`/`CLS`), accessible, and free of broken images/links | High-SKU catalogs suffer silent broken images, slow third-party scripts, and accessibility checkout blockers | Template-level browser + `axe-core` coverage, image/alt/dimension audits, PSI Core Web Vitals telemetry, and priority ranking |
| 6 | **Students** (web dev, HCI, capstone learners) | Learn why accessibility, semantic HTML, SEO, and Core Web Vitals fail and how to fix real markup | Linters flag errors without explaining *why it matters* or showing real-world fix patterns | Educational Margin Notes (`whyItMatters` + `howToFix` + code patch drafts) grounded in real inspected pages |
| 7 | **Institutions** (universities, public sector, nonprofits) | Verify WCAG 2.2 AA compliance, clean link integrity, and content clarity across public portals on tight budgets | Compliance audits require verifiable evidence trails and clear documentation of what could vs could not be tested | Deterministic `axe-core` WCAG 2.2 AA audit trail, transparent `"not measured"` reporting for gated/blocked checks, and exportable reports |

---

## 3. Core User Stories

### Intake, Safety & Crawling
- **US-01**: As any user, I enter a website URL and receive immediate syntax validation and safe SSRF/private-network protection so internal infrastructure is never probed.
- **US-02**: As a user running an inspection, I watch **Page Field** squares fill live (`queued` → `crawling` → `passed | warnings | critical | not_measured | error`) so I know progress and coverage in real time.

### Deterministic Inspection & Scoring
- **US-03**: As a developer or SEO specialist, I inspect deterministic rules across 6 weighted categories (**SEO 20%**, **Performance 20%**, **Accessibility 20%**, **Links 15%**, **Images 10%**, **Content 15%**) rendered in **Site Core** so every point of the `0–100` score is traceable to concrete rules.
- **US-04**: As an institutional auditor, any check that fails to run (blocked by `robots.txt`, timeout, missing API key, or exhausted sandbox quota) explicitly displays **`"not measured"`** with a reason — never `"passed"`.
- **US-05**: As a developer, every finding displays all 11 contract fields (`ruleId`, `category`, `severity`, `confidence`, `effort`, `pageUrl`, `selector`, `snippet`, `evidence`, `whyItMatters`, `howToFix`) alongside a Margin Note pointer.

### AI Explanation, Grouping & Fix Drafting
- **US-06**: As a site owner or student, I read grouped root-cause clusters and plain-language `whyItMatters` / `howToFix` explanations with drafted code patches — knowing the AI cannot alter deterministic scores or invent findings.
- **US-07**: As a user on free/rate-limited tiers, if AI synthesis is unavailable, I still receive the complete deterministic ledger and rule-based remediation templates without broken screens or fake AI text.

### Reports, Auth & Longitudinal History
- **US-08**: As a returning user, I sign in with Supabase Auth to save inspection history, compare score changes over time for each site, export JSON/Markdown reports, and share read-only report links.

---

## 4. Phased Scope: Version 1 / Version 2 / Version 3

| Capability | Version 1 (MVP — Phases 1–4) | Version 2 (Growth & Automation) | Version 3 (Platform & Teams) |
| :--- | :--- | :--- | :--- |
| **URL Guard & Crawler** | SSRF-safe HTTP/DNS/redirect validator, `robots.txt` + `sitemap.xml` discovery, bounded same-origin crawl (up to 25 pages) | Configurable crawl depth/include-exclude path patterns, up to 100+ pages, optional `is-agentic` check | Authenticated/staging target inspection via user-supplied header/cookie vault |
| **Analyzers** | HTML parser SEO/links/images/content rules, PageSpeed Insights API (mobile+desktop seed), `axe-core` WCAG 2.2 AA in Playwright/Sandbox on key pages | Multi-template Playwright CWV traces, structured data (JSON-LD) validator, PDF/document link checks | Custom user rule packs, regional multi-POP latency checks |
| **Scoring & Ranking** | Weighted 6-layer **Site Core**, deterministic impact×confidence×effort ranking, strict `"not measured"` accounting | Site-over-site baseline comparison and regression diffing (`+8` / `-4` delta per layer) | Custom category weight profiles per organization (e.g., Accessibility-strict for institutions) |
| **AI Layer** | Vercel AI SDK + AI Gateway grouping, root-cause Margin Notes, and code fix drafting (cached in Postgres) | Multi-finding PR patch bundles & framework-aware fix hints (Next.js, plain HTML) | Natural-language Q&A scoped strictly to a completed inspection's deterministic evidence |
| **Accounts, Reports & Sharing** | Supabase Auth, private RLS history per user, live Realtime progress, JSON/Markdown export, read-only share token links | Scheduled recurring re-inspections (`@vercel/schedules`) + regression alerts (Resend email) | Agency workspaces/teams, branded white-label PDF/HTML ledger exports, Slack/webhook notifications (`chat-sdk`), GSC integration (`vercel-connect`) |

---

## 5. Success Measures & Acceptance Metrics

| Metric | Target | Measurement Method |
| :--- | :--- | :--- |
| **Deterministic Integrity** | **100%** of findings carry all 11 schema fields; **0%** unexecuted checks ever labeled `"passed"` | Automated unit + integration tests against simulated timeouts, 403s, missing keys, and quota pauses |
| **Prompt-Injection & SSRF Safety** | **0** SSRF bypasses (`localhost`, `169.254.169.254`, private CIDRs, DNS rebinding); **0** AI score mutations | Dedicated adversarial SSRF & prompt-injection test suite |
| **Core Web Vitals (App UI)** | `LCP <= 2.5s`, `INP <= 200ms`, `CLS <= 0.1` across `/`, `/runs/[id]`, `/history` | Playwright CWV checks + Chrome DevTools performance trace + Lighthouse CI |
| **Accessibility** | **0** serious/critical WCAG 2.2 AA violations across Paper & Carbon themes at `360px`–`1440px` | `@axe-core/playwright` + Chrome DevTools accessibility tree inspection |
| **Hobby/Free Cost Compliance** | **$0/mo** baseline operation within Vercel Hobby + Supabase Free + AI Gateway $5 free tier + PSI free quota | Budget & quota telemetry + verified fallback transitions when Sandbox/Workflow/Gateway throttle |
| **End-to-End Reliability** | `>= 98%` successful completion (or clean partial + `not_measured` completion) on valid public URLs | Integration & preview smoke tests across representative static, SSR, and SPA targets |
