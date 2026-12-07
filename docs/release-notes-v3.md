# WebInspect AI — Version 3.0 Release Notes

**Release Date:** 2026-12-07  
**Scope:** Phases 15–19 (Ask Your Audit, Teams & Client Portfolios, Branded Reporting, ML Data Gate & Collection, Release Hardening)

---

## Highlights Added in Version 3

### Phase 15 — Ask Your Audit (`/ask`, `SHEET 17`)
- **Archival Enquiry Sheet:** Plain-language audit queries formatted with question headings, numbered answer entries, linked margin citations, explicit `"the audit does not show this"` honesty when data is absent, and confirmation-gated Action Drafts (`Task List`, `Fix Plan`, `Client Email`).
- **Strict Grounding & Security:** Backed solely by four parameterized RLS-scoped read-only tools (`getFindings`, `getPages`, `getScores`, `getComparisons`) with HTML/prompt-injection delimiting and Slack/Discord `/api/chat/ask` command support.

### Phase 16 — Teams & Client Portfolios (`/portfolio`, `/team`, `SHEET 18–19`)
- **Multi-Tenant Organizations & Folder Isolation:** Postgres Row Level Security (`private_rls` helpers) enforcing `owner`, `admin`, `analyst`, and folder-scoped read-only `client_viewer` permissions across workspace tables and private Supabase Storage prefixes.
- **Client Portfolio Register:** Paginated dense ruled rows (`25` per page) displaying miniature 6-layer Site Core spectra, health score deltas, critical issue counts, upcoming schedules, open task counts, safe personal-project migration, JSON archive exports, and free-plan monthly quotas.

### Phase 17 — Branded Reporting & Client Portal (`/reports`, `/r/[token]`)
- **Agency Brand Kit Studio:** Custom agency logo upload (`.svg`/`.png`/`.webp` sanitized in private Storage), WCAG 2.2 AA contrast validation for brand accents on Paper & Carbon surfaces, **Executive** / **Developer** / **Progress** templates, live section builder with locked **Method & Limitations**, scheduled `pending_approval` queue, verified custom domains, and read-only Client Portal links (`private, no-store`) with comments, acknowledgements, and Three.js/static cover fallback.

### Phase 18 — Machine Learning Data Gate & Collection Only (`/settings#ml-data-gate`, `/history`)
- **Strict Data Gate Compliance:** Live Postgres inspection recorded `0` pre-existing consented real telemetry rows across required thresholds (`150`/`1,000`/`150` real hosts), so predictive training & model activation remained gated (`ml-predictions-enabled = off`, zero Python stack added).
- **Privacy-First Collection:** Opt-out by default (`ml_consent_preferences`), immediate hard delete of `ml_dataset_samples` on opt-out, salted HMAC-SHA256 de-identification (`ds-v1.0.0`), synthetic test-host filtering, simple baselines (`baselines.ts`), and dashed/hatched `"NOT ENOUGH DATA · OFF"` placeholders.

### Phase 19 — Release Hardening, Monitoring & Rollback Proof
- Applied `phase19_harden_indexes_rls` adding `51` foreign-key covering indexes, explicit `psi_cache` deny policy, and `public.run_phase19_retention_cleanup()`.
- Optimized `getPortfolioRegister` (chunked `.in()` filters + O(N) map indexing) and paginated `PortfolioRegisterClient`.
- Extended `/status` & `monitoring.ts` with `AI_QUALITY_DEGRADATION`, `ML_MODEL_DRIFT_HIGH`, and `COST_QUOTA_PRESSURE` alerts.
- Verified non-destructive logical backup restore drill, `rollback_v3_to_v2.sql` dry-run, multi-tenant V3 RLS isolation (`supabase/tests/rls_isolation_v3.sql`), and full V1/V2/V3 flag-off/flag-on regression + WCAG 2.2 AA + Inspection Ledger UI audits.
