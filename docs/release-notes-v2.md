# WebInspect AI — Version 2.0 Release Notes

**Release Date:** 2026-12-05  
**Scope:** Phases 10–14 (Continuous Inspection, Workflow Automation, Site Architecture & AI Search Readiness)

---

## Highlights Added in Version 2

### Phase 10 — Scheduled Audits & Noise-Controlled Alerts (`/schedules`, `/alerts`, `/unsubscribe`)
- **Automated Schedules (`SHEET 13`):** Daily, weekly, and monthly recurring project audits defaulting to `Asia/Kolkata` timezone, ruled calendar visualization of past runs and upcoming slots, Pause/Resume/Run-Now controls, per-user limits, unique slot deduplication, non-overlap guards, and auto-pause after repeated failures.
- **Smart Alerting & Multi-Channel Delivery (`SHEET 14`):** Score drop, new critical issue, new broken links, retry-verified unreachable site, and worsened CWV rules — gated by matching scoring version and comparable page coverage. Supports In-App Logbook, Email, HMAC-signed Webhooks, Slack/Discord chat channels, weekly digests, delivery logs with retries, and one-click `/unsubscribe`.

### Phase 11 — Turn Findings Into GitHub Issues (`/settings`, `/issues`, `/issues/[ruleId]`)
- **Least-Privilege GitHub Connection:** Users authenticate their own GitHub accounts (`issues:write`, `metadata:read`), map one repository per project, and wipe stored AES-256-GCM tokens immediately upon disconnect.
- **Work Order Export & Verified Webhook Sync:** Single, grouped, and batched issue exports with exact preview, crawled snippet escaping + accidental `@mention` neutralization, optional stored-evidence AI rewrite (`labelled as AI`), public-repository privacy warnings, rule-level fingerprint deduplication, and verified webhook sync (`closed` issues move findings to `awaiting_verification` until verified fixed).

### Phase 12 — Site Structure Map (`/structure`, `SHEET 15`)
- **Architectural Link Plan & Accessible Tree Table:** Deterministic BFS click-depth layout from `/` across folder blocks with redirect/canonical resolution, sitemap orphan detection with crawl-cap uncertainty disclosure, hub/dead-end/deep-page overlays (`Health`, `Severity`, `HTTP Status`, `Word Count`), multi-audit structure comparison (`Added`, `Removed`, `Moved`), rule-based internal link suggestions, SVG/PNG/CSV export, and full keyboard/mobile Tree Table parity.

### Phase 13 — AI Search Readiness (`/ai-readiness`, `SHEET 16`)
- **Versioned Crawler Matrix & Rendering Parity:** Evaluates `robots.txt` rules per documented AI crawler split by purpose (`search`, `user_request`, `training`) with RFC 9309 precedence, `<meta name="robots">` / `X-Robots-Tag` snippet directives, pre-JS static HTML vs rendered DOM side-by-side diffs, JSON-LD visible match validation, clarity signals, manual-only draft `robots.txt` workbench, and unpenalized experimental `/llms.txt` inspection — kept strictly separate from `SiteCore` health scores without ranking promises.

### Phase 14 — Security Hardening, Operational Monitoring & Staged Release
- App-wide security headers (`Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `HSTS`).
- User-targeted staged rollout controls (`identifyWebInspectUser` across Vercel Flags: Stage 1 Owner -> Stage 2 Test Users -> Stage 3 Everyone) with clean V1 fallback when disabled.
- Live operational alerting for `MISSED_SCHEDULES_HIGH`, `DELIVERY_FAILURE_RATE_HIGH`, and `GITHUB_EXPORT_ERROR_RATE` on `/status`.
- Proven database rollback script ([rollback_v2_to_v1.sql](file:///D:/My%20Project/WebInspect%20AI/supabase/rollbacks/rollback_v2_to_v1.sql)) alongside updated Privacy Policy, User Guide, and Production Runbook.
