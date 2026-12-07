# WebInspect AI — Academic & Technical Engineering Report

**Project:** WebInspect AI (*The Inspection Ledger*)  
**Versions Covered:** Version 1 (Core Deterministic Audit & Grounded AI), Version 2 (Automation, GitHub Sync, Site Architecture & AI Readiness), Version 3 (Enquiry Sheet, Multi-Tenant Portfolios, Branded Dossiers, ML Data Gate & Production Hardening)  
**Target Operating Constraint:** `$0/month` free tier (Vercel Hobby + Supabase Free + Google PSI v5 + Vercel AI Gateway free allocation)

---

## 1. Abstract

Automated website auditing tools frequently suffer from two structural flaws: opaque "AI scores" that hallucinate defects without DOM evidence, and unmeasured checks (such as blocked Lighthouse calls or gated pages) silently treated as passing. **WebInspect AI** separates deterministic engineering inspection from natural-language synthesis. Static HTML analyzers, DNS-pinned SSRF-safe crawlers, headless WCAG 2.2 AA browser checks, and weighted scoring (`25/25/20/10/10/10`) execute deterministically first. Large language models and statistical pipelines run downstream under strict read-only grounding, untrusted-data isolation, explicit draft labeling (`draft - review`), and reversible feature flags.

---

## 2. System Architecture & Defense-in-Depth

### 2.1 Control Plane vs Execution Pipeline
- **Application Layer:** Next.js 16 App Router (`cacheComponents: true`) running on Node.js Fluid Compute, enforcing security headers (`Content-Security-Policy` without `'unsafe-eval'`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `HSTS`) and `private, no-store` tenant isolation across shared report & client portal routes (`/r/[token]`, `/api/r/[token]`, `/reports`).
- **Durable State Machine:** Postgres row-level lease table (`audit_jobs`) transitions runs across `queued -> crawling -> analyzing -> scoring -> done | partial | failed`, paired with Vercel Queues (`@vercel/queue`) and bounded fallback execution (`/api/audits/[auditId]/step`) respecting Hobby compute ceilings.

### 2.2 Security & Multi-Tenant Isolation
- **SSRF & DNS Rebinding Guard (`src/features/crawler/guard.ts`):** Validates scheme (`http:`/`https:`), ports (`80`/`443`), unwraps IPv4-mapped IPv6 addresses, rejects private/loopback/link-local/IMDS CIDR ranges on every manual redirect hop, and pins resolved IPs at socket level.
- **Cryptographic Secrets & Signed Payloads (`src/features/notifications/crypto.ts`, `src/features/github/webhooks.ts`):** Encrypts outbound notification and GitHub tokens using AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) and verifies webhook / chat / unsubscribe requests with constant-time HMAC-SHA256 signatures.
- **Postgres Multi-Tenant RLS (`supabase/migrations/20261206090000_phase16_teams_portfolios.sql`, `20261206095000_phase17_branded_reporting.sql`):** `private_rls` security-definer helpers scope every workspace table and private Supabase Storage path across four roles (`owner`, `admin`, `analyst`, `client_viewer`), isolating client viewers strictly to assigned `client_folders`.
- **Prompt Injection & Schema Confinement (`src/features/ai/guardrails.ts`, `src/features/ai/ask-tools.ts`):** Strips HTML comments and script payloads, fences target page fragments inside `<untrusted_crawled_content>` delimiters, limits `/api/ai/ask` to four parameterized RLS-enforced tools, rejects arbitrary SQL or citation hallucination, and neutralizes CSV formula prefixes (`=`, `+`, `-`, `@`, `\t`, `\r` including leading whitespace).

---

## 3. Deterministic Analysis, Scoring & ML Data Gate

### 3.1 Weighted Health Score Formalism
Across six scored categories (`seo` 25%, `performance` 25%, `accessibility` 20%, `links` 10%, `images` 10%, `content` 10%):

$$\text{CategoryScore}_c = \max\left(0, 100 - \sum_{r \in c} \text{penalty}(\text{severity}_r) \times \text{reach}_r\right)$$

where severities carry fixed weights (`Critical = 40`, `High = 20`, `Medium = 10`, `Low = 4`) and any layer lacking valid measurements reports `status = "not_measured"` while remaining measured categories re-normalize proportionally without inflating the composite score. Informational passive security header findings (`security`) and AI Search Readiness probes carry `0` score weight.

### 3.2 Honest Empirical ML Data Gate (Phase 18)
Before introducing predictive models or secondary runtimes, live Postgres telemetry was audited against minimum sample/host gates (`>= 150` real hosts / `>= 1,500` audits for `anomaly_detector`; `>= 1,000` real hosts / `>= 25,000` 2xx pages for `content_clusterer`; `>= 150` domains / `>= 2,000` resolution labels for `priority_tuner`). With `0` pre-existing consented real samples in production, the gate constrained implementation strictly to:
1. Default opt-out consent controls (`ml_consent_preferences`) with immediate hard-delete on opt-out.
2. Keyed HMAC-SHA256 de-identified collection (`ds-v1.0.0`) stripping URLs, HTML, CSS selectors, and PII and excluding synthetic/localhost targets.
3. Simple deterministic baselines (`Rolling Median + MAD Z-Score`, `TF-IDF + Word-Count Heuristic`, `Deterministic Severity x Blast-Radius Ranking`) held behind `ml-predictions-enabled = off`, accompanied by hatched/dashed UI states (`NOT ENOUGH DATA · OFF`) ensuring predictive layers never mutate deterministic findings or Site Core scores.

---

## 4. Hardening, Reliability & Verification Summary

- **Database Indexes, Restore & Rollback:** `20261207121500_phase19_harden_indexes_rls.sql` indexes all 51 previously unindexed foreign keys identified by Supabase Performance Advisors, locks `psi_cache` with an explicit deny policy (`0` remaining table-level security lints), and provides `run_phase19_retention_cleanup()`. Reversible down-migrations (`rollback_v2_to_v1.sql` and `rollback_v3_to_v2.sql`), multi-tenant folder RLS (`RLS_V3_PASSED`), and non-destructive logical JSON export/restore integrity (`BACKUP_RESTORE_DRILL_PASSED`) executed cleanly inside rolled-back Postgres transactions.
- **Large Portfolio Scalability & DevTools Profile:** `getPortfolioRegister` chunks `.in()` predicates at 100 IDs and indexes folders, members, and open tasks in O(N) maps; `PortfolioRegisterClient` paginates desktop and mobile views to `25` rows per page. Chrome DevTools uncached reload profiling on `/` recorded `LCP = 629 ms` (`TTFB = 44 ms`), `CLS = 0.00`, `canvasCount = 0`, and `0` console errors across Paper and Carbon routes, with `/r/[token]` verified serving `Cache-Control: private, no-store, max-age=0` and `CDN-Cache-Control: no-store`.
- **Operational Observability (`monitoring.ts`, `/status`):** Tracks 24h audit SLOs, queue lease health, PSI fallback rates, V2 schedule/delivery/GitHub health, and V3 AI grounding helpfulness, ML drift PSI, and combined AI/organization quota pressure.
- **Automated Verification Gates:** Enforced across Prettier, TypeScript, ESLint, `npm audit --omit=dev --audit-level=high`, the `29`-file Vitest unit/security/scale/RLS suite, and the `44`-case Playwright Chromium/Firefox responsive (`360px`–`1920px`, `200%` zoom), WCAG 2.2 AA (`@axe-core/playwright`), and feature-flag OFF/ON regression suite.

---

## 5. Known Boundaries & Limitations

1. **Automated Accessibility Bounds:** Programmatic `axe-core` rules validate DOM-detectable WCAG 2.2 AA criteria (~30–40% of total success criteria); screen-reader usability, focus order ergonomics, and semantic image quality require human evaluation.
2. **Contextual Image Alt-Text:** Without transmitting rendered pixels to multimodal vision models, drafted `alt` attributes remain contextual estimates flagged `draft - review`.
3. **Target Bot Walls & Free-Tier Telemetry:** Pages gated by strict CAPTCHAs or WAF interstitials report honestly as `unverified / not_measured`. Automated Vercel Agent PR Code Review and Observability Plus `vc metrics` retention require Vercel Pro/Enterprise upgrades outside the `$0/mo` baseline; equivalent checks run via GitHub Actions CI, OpenTelemetry hooks, and `/status` Postgres telemetry.
