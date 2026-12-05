# WebInspect AI — Demo Kit & Academic Report Outline

## Part A: Owned-Site Live Demo Audit Profile

- **Recommended Owned Demo Target:** `https://webinspect-ai.vercel.app` (or any staging static HTML fixture hosted under your own domain) — never run unprompted live load demos against third-party domains.
- **Baseline Checks Demonstrated:**
  1. Intake validation (`/`) — demonstrates instant SSRF rejection of `http://127.0.0.1` vs valid queueing of owned URL.
  2. Live crawl telemetry (`/audit/[auditId]`) — six analyzer ledger lines filling cleanly alongside Page Field route squares.
  3. Inspection Workspace (`/overview` & `/issues`) — Dev View vs Simple View toggle, `⌘K` command search, CSV export with formula neutralization.
  4. Grounded AI Margin Note (`/issues/[ruleId]`) — `Explain Finding` citing stored evidence fragments + `draft - review` fix drafts + `Helpful` persistence.
  5. Reporting & Revocable Privacy (`/reports` -> `/r/[token]`) — multi-page B&W archival PDF export, expiring `noindex` share link, and immediate revocation test.
  6. Production Telemetry (`/status`) — live 24h metrics, OpenTelemetry spans, and `Run Synthetic Alert Test`.

---

## Part B: 5-Minute Structured Demo Script

- **0:00 – 0:45 | Problem & Design Contract (`/`):** Show the Swiss archival Inspection Ledger layout, submit an SSRF URL (`http://169.254.169.254`) to demonstrate defense-in-depth blocking, then submit your owned target URL.
- **0:45 – 1:45 | Live Crawl & Six Analyzers (`/audit/[auditId]`):** Point out robots/sitemap parsing, per-host politeness, real-time logs, and unmeasured honesty badges (`Not measured` never disguised as passed).
- **1:45 – 3:00 | Workspace & Verification (`/overview`, `/issues/[ruleId]`):** Walk through Site Core weighted layers (`25/25/20/10/10/10`), Ruled Core Web Vitals scales (Lab vs CrUX Field), and `Verify Single Fix`.
- **3:00 – 4:15 | Grounded AI & Reporting (`/issues`, `/reports`, `/r/[token]`):** Generate an `AI explanation` showing exact quoted evidence fragments, point out `"draft - review"` + contextual guess warning on `alt_text`, download the B&W multi-page PDF, open an expiring `noindex` share URL, and click `Revoke Link` to prove instant termination.
- **4:15 – 5:00 | Production Operations (`/status`, `/bot`):** Open System Status, review live sanitized metrics, trigger `Run Synthetic Alert Test`, and note CI gates & instant Vercel rollback capability.

---

## Part C: Academic / Technical Report Outline

### 1. System Architecture
- **1.1 Control vs Execution Separation:** Next.js App Router SSR/PPR boundary, RLS-enforced Supabase data model, signed `HttpOnly` guest cookies vs authenticated project ownership.
- **1.2 Durable Crawl Pipeline:** Postgres row-level lease state machine (`queued -> crawling -> analyzing -> scoring -> done/partial/failed`), resumable BFS frontiers, stale-lease reclaim.
- **1.3 Security Architecture:** Socket-level IP pinning against DNS rebinding, isolated Playwright browser interception, CSP/HSTS, BotID + HMAC-IP rate limits, CWE-1236 CSV protection.

### 2. Deterministic Analysis & Scoring Method
- **2.1 Rule Registry & Evidence Model:** 52 pure, fixture-tested rules across SEO, Links, Images, Content, Accessibility (`axe-core`), and passive Security Hygiene.
- **2.2 Weighted Health Score Formalism:** Deductions (`max(0, 100 - sum(penalty * reach))`), proportional reweighting for partial telemetry (`not_measured`), site-wide blocker caps (`<= 50`), Fix First ROI priority equation.
- **2.3 Grounded LLM Pipeline:** Zero-tool structured schema extraction (`ai` SDK), untrusted data delimiting (`<untrusted_crawled_content>`), hallucinated citation rejection, SHA-256 digest caching, and deterministic offline fallback.

### 3. Verification & Empirical Testing
- **3.1 Analyzer Accuracy:** Planted-defect vs clean-site fixture test suites (false-positive / false-negative validation).
- **3.2 Security & Hostile Target Testing:** DNS rebinding, slow/stalled sockets, oversized stream truncation, redirect loops, concurrent worker lease contention load benchmark.
- **3.3 Quality, Performance & Accessibility:** Automated CI budgets (Three.js zero-LCP impact, bundle size limits), cross-browser Playwright responsive (`360px`–`1920px`), 200% zoom, reduced motion, and WCAG 2.2 AA (`AxeBuilder`).

### 4. Limitations & Future Work
- **4.1 Accessibility Automation Bounds:** Automated checks verify ~30–40% of WCAG criteria; screen-reader usability, focus logic, and alt-text accuracy require manual review.
- **4.2 Contextual AI Image Alt-Text:** Without vision-model pixel transmission, generated alt-text remains a contextual guess explicitly labeled `draft - review`.
- **4.3 Crawl & Telemetry Constraints:** Dynamic SPAs behind hard CAPTCHAs/WAF challenges report honestly as `unverified / not_measured` to avoid deceptive scoring; Observability Plus / Vercel Agent PR reviews depend on Pro/Enterprise billing tiers.
