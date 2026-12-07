# WebInspect AI — Production Runbook

## 1. Environment Variables & Secrets

| Variable | Scope | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Prod / Preview / Dev | Supabase project REST/Auth origin |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Prod / Preview / Dev | Public anon key strictly constrained by RLS |
| `SUPABASE_SECRET_KEY` | Server Only (Prod / Preview) | Service role key for job leases, guest claim, retention & deletion |
| `GUEST_TOKEN_SECRET` | Server Only (Prod / Preview) | HMAC secret for signing guest tokens and hashing abuse-control IPs |
| `TOKEN_ENCRYPTION_KEY` | Server Only (Prod / Preview) | 32-byte key (hex/base64) for AES-256-GCM encryption of GitHub tokens, webhook secrets, and notification channel secrets |
| `NEXT_PUBLIC_SITE_URL` | Prod (`https://webinspect-ai.vercel.app`) | Canonical base for OpenGraph metadata (`metadataBase`) and unsubscribe URLs |
| `FLAGS` / `FLAGS_SECRET` | Server Only (Prod / Preview / Dev) | Vercel Flags SDK evaluation & Flags Explorer secret |
| `VERCEL_OIDC_TOKEN` | Vercel Runtime / `.env.local` | OIDC token used by `@flags-sdk/vercel` and Vercel Queue / Connect |
| `V2_ROLLOUT_STAGE` | Optional Env Override | Emergency/local stage override (`off` \| `owner` \| `test_users` \| `everyone`) |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | Optional Server Secret | Transactional email alerts & weekly digest transport |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` / `GITHUB_WEBHOOK_SECRET` | Optional Server Secret | GitHub OAuth/App connect + HMAC-SHA256 webhook verification |
| `PSI_API_KEY` | Optional Server Secret | PageSpeed Insights API key for expanded quota |
| `AI_GATEWAY_API_KEY` | Optional Server Secret | Vercel AI Gateway key (or Vercel OIDC token) |
| `ML_DATASET_SALT` | Optional Server Secret | Dedicated HMAC-SHA256 salt for anonymizing consented Phase 18 ML dataset samples |
| `OPS_ALERT_WEBHOOK_URL` | Optional Server Secret | HTTPS Slack/Discord/PagerDuty webhook target for `dispatchMonitoringAlerts` |

## 2. Database Migrations, Compatibility & Backups (Supabase)

- Apply additive SQL files in `supabase/migrations/` (`20261204091500` .. `20261207121500`) cleanly using Supabase CLI / MCP (`apply_migration`).
- All V2 (`phase10` .. `phase13`) and V3 (`phase15` .. `phase19`) schema additions maintain **N-1 schema compatibility** with prior application builds during staged rollouts.
- **Retention Cleanup:** Periodically invoke `SELECT public.run_phase19_retention_cleanup();` (extends `run_phase8_retention_cleanup()`) to prune expired `psi_cache`, stale unclaimed guest audits (`> 14d`), expired/revoked shares & invitations (`> 30d`), old `webhook_events`/`schedule_runs` (`> 90d`), and old `usage_events` (`> 90d`).
- **Backups & Verified Restore Drill:** Verify snapshots before DDL changes. Non-destructive logical JSON export/restore integrity (`organizations -> projects -> audits -> scores`) and transaction rollback drills are verified in Postgres (`rollback_v3_to_v2.sql` + `supabase/tests/rls_isolation_v3.sql`).

## 3. Staged Feature Flag Rollout Workflow (Version 2 & Version 3)

Eight Vercel Flags (`flags-sdk` + `@flags-sdk/vercel` with `identifyWebInspectUser` matching `user.id`, `user.name`, `user.email`):
- **V2 Flags:** `scheduled-audits-enabled`, `github-issues-enabled`, `site-structure-map-enabled`, `ai-readiness-enabled`
- **V3 Flags:** `ask-your-audit-enabled`, `teams-portfolios-enabled`, `branded-reporting-enabled`, `ml-predictions-enabled` (strictly `off` until consented real data clears Phase 18 gate and beats held-out baselines)

Rollout stages (confirm with project owner before advancing each stage):
1. **Stage 1 — Owner Only (`faisulmujahith2005@gmail.com`)**: Configure Vercel Flags targeting rules on `user.name` (`is_one_of`) for owner email while default fallthrough stays `off` / `disabled`.
2. **Stage 2 — Test Users Cohort**: Expand the targeting rule list to approved test-user emails and monitor `/status` + logs cleanly.
3. **Stage 3 — Everyone**: Update fallthrough variant to `on` / `enabled` on production; verify V1, V2, and V3 health checks stay green.
4. **Emergency Kill Switch**: Flip any individual Vercel Flag off in dashboard/CLI (no redeploy required) or override via env (`ASK_YOUR_AUDIT_ENABLED=false`, `TEAMS_PORTFOLIOS_ENABLED=false`, `BRANDED_REPORTING_ENABLED=false`, `ML_PREDICTIONS_ENABLED=false`).

## 4. Release & Promotion Workflow (GitHub -> CI -> Vercel)

1. Develop on `phase-*` or feature branch; open Pull Request against `main`.
2. Automated GitHub Actions (`.github/workflows/ci.yml`) runs Prettier, TypeScript, ESLint, `npm audit --omit=dev --audit-level=critical`, production `next build`, Vitest suite, and Playwright cross-browser Chromium/Firefox/WebKit suite.
3. Vercel builds the PR Preview URL. Verify `/api/health`, `/status`, HTTP security headers (`CSP`, `X-Frame-Options`, `nosniff`), and V1/V2 flows against Preview before merging PR to `main`.
4. Note on **Vercel Agent PR Review & Observability Plus Metrics**: Team `projects-f4ef` is on the Hobby plan, where automatic Vercel Agent Code Review and Observability Plus `vc metrics` dashboards require Pro/Enterprise billing upgrade. OpenTelemetry instrumentation (`src/instrumentation.ts`), redacted structured JSON logging, `@vercel/functions` `metric()` hooks, and `/status` operational alert tracking work seamlessly across all plans.

## 5. Tested Rollback Procedure (App + Database)

### A. Instant Vercel Deployment Rollback (N-1 Safe)
1. Check rollback status (read-only):
   ```bash
   vercel rollback status --project webinspect-ai --scope projects-f4ef
   vercel ls --environment production --project webinspect-ai --scope projects-f4ef
   ```
2. Verify DB schema compatibility with target previous deployment (e.g. `dpl_3vk2PP3ifke9HLVgroX2Z9naiaDK`). Because V2 migrations are strictly additive, N-1 app deployments run cleanly without schema modification.
3. Execute instant rollback:
   ```bash
   vercel rollback <previous-prod-deployment-id> --project webinspect-ai --scope projects-f4ef
   ```
4. **Restore Auto-Assignment:** Rolling back pauses Git auto-assignment to `webinspect-ai.vercel.app`. After merging a `git revert` PR cleanly to `main` and verifying the new deployment, restore automatic domain updates with:
   ```bash
   vercel promote <new-healthy-prod-deployment-url> --project webinspect-ai --scope projects-f4ef
   ```

### B. Full Schema Rollback (`rollback_v3_to_v2.sql` & `rollback_v2_to_v1.sql`)
Only run after disabling affected feature flags (`off`) and verifying zero required records remain:
1. **V3 -> V2 Rollback:** Execute [rollback_v3_to_v2.sql](file:///d:/My%20Project/WebInspect%20AI/supabase/rollbacks/rollback_v3_to_v2.sql) inside a verified Postgres transaction to drop Phases 15–19 additions (`audit_enquiries`, organizations/folders/tasks, branded reporting/approvals/portals, ML consent/dataset/registry, V3 policies/indexes) while restoring V2 owner-only RLS policies and preserving V1+V2 audits/schedules/GitHub links.
2. **V2 -> V1 Rollback:** Execute [rollback_v2_to_v1.sql](file:///d:/My%20Project/WebInspect%20AI/supabase/rollbacks/rollback_v2_to_v1.sql) inside a verified Postgres transaction if reverting all V2 schedules, alert channels, GitHub integrations, site map, and AI readiness columns back to V1.

## 6. Domain Checklist (Ask Before Buying)

- Current verified production domain: `webinspect-ai.vercel.app`.
- Always confirm pricing, renewal terms, and registrar transfer preference with the project owner before calling `buy_domain` or purchasing a custom apex domain.

## 7. Incident Triage & Alert Playbook (V1 + V2)

| Alert Code | Trigger | First Action |
|---|---|---|
| `AUDIT_FAILURE_RATE_HIGH` | 24h success `< 85%` | Inspect `vercel logs` (`logOperationalEvent`), verify target reachability / SSRF rules / Supabase health |
| `QUEUE_BACKLOG_HIGH` | Active `> 25` or stale leases `> 3` | Check `/api/audits/[auditId]/step` runtime timeouts (`maxDuration`), inspect `audit_jobs` |
| `PSI_OUTAGE_RATE` | `>= 5` PSI `not_measured` | Check `PSI_API_KEY` quota limits; confirm graceful partial-audit fallback works cleanly |
| `AI_DAILY_BUDGET_ALERT` | 24h AI spend `>= $5.00` | Confirm daily per-user/guest quotas (`AI_DAILY_QUOTAS`), check `ai_explanations` cache hit rate |
| `MISSED_SCHEDULES_HIGH` | `>= 2` missed/failed runs or `> 0` overdue >30m / auto-paused | Check `vercel.json` `scheduled-audits-dispatcher`, queue consumer `/api/queues/scheduled-audits`, and schedule failure reasons |
| `DELIVERY_FAILURE_RATE_HIGH` | `>= 25%` failed out of `>= 2` deliveries (24h) | Check `RESEND_API_KEY`, webhook TLS targets / SSRF blocks, Slack/Discord `@vercel/connect` credentials in `/api/queues/alert-deliveries` |
| `GITHUB_EXPORT_ERROR_RATE` | `>= 3` export or webhook errors (24h) | Check GitHub API rate-limit resets, revoked OAuth tokens (`401`/`403`), missing repos (`404`), and `GITHUB_WEBHOOK_SECRET` |
| `AI_QUALITY_DEGRADATION` | Unhelpful feedback `>= 40%` (`>= 5` ratings) or fallback `>= 50%` | Check AI Gateway status, prompt-injection reject logs, and `VERCEL_OIDC_TOKEN` / `AI_GATEWAY_API_KEY` validity |
| `ML_MODEL_DRIFT_HIGH` | Active model `drift_status = 'drifted'` or `drift_psi >= 0.25` | Flip `ml-predictions-enabled` off in Vercel Flags (`kill_switch_engaged = true`), audit held-out feature shifts, keep deterministic Site Core intact |
| `COST_QUOTA_PRESSURE` | Combined AI spend `>= $3.75` or `>= 3` orgs at `>= 80%` monthly quota | Verify per-user/org daily & monthly quotas, review cache hit rates on `ai_explanations` & `audit_enquiries` |
