# WebInspect AI — Production Runbook

## 1. Environment Variables & Secrets

| Variable | Scope | Notes |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Prod / Preview / Dev | Supabase project REST/Auth origin |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Prod / Preview / Dev | Public anon key strictly constrained by RLS |
| `SUPABASE_SECRET_KEY` | Server Only (Prod / Preview) | Service role key for job leases, guest claim, retention & deletion |
| `GUEST_TOKEN_SECRET` | Server Only (Prod / Preview) | HMAC secret for signing guest tokens and hashing abuse-control IPs |
| `NEXT_PUBLIC_SITE_URL` | Prod (`https://webinspect-ai.vercel.app`) | Canonical base for OpenGraph metadata (`metadataBase`) |
| `PSI_API_KEY` | Optional Server Secret | PageSpeed Insights API key for expanded quota |
| `AI_GATEWAY_API_KEY` | Optional Server Secret | Vercel AI Gateway key (or Vercel OIDC token) |
| `OPS_ALERT_WEBHOOK_URL` | Optional Server Secret | HTTPS Slack/Discord/PagerDuty webhook target for `dispatchMonitoringAlerts` |

## 2. Database Migrations & Backups (Supabase)

- Apply additive SQL files in `supabase/migrations/` cleanly using Supabase CLI / MCP (`apply_migration`).
- Never drop/truncate user tables inside releases that may need instant deployment rollback (maintain N-1 schema backward compatibility).
- **Retention Cleanup:** Periodically invoke `SELECT public.run_phase8_retention_cleanup();` (or schedule via `pg_cron` on Pro) to prune expired `psi_cache`, stale unclaimed guest audits (`> 14d`), expired/revoked shares (`> 30d`), and old `usage_events` (`> 90d`).
- **Backups:** Verify daily snapshots in Supabase Dashboard -> Database -> Backups before schema migrations; store clean `pg_dump` schema snapshots prior to breaking alters.

## 3. Release & Promotion Workflow (GitHub -> CI -> Vercel)

1. Develop on `phase-*` or feature branch; open Pull Request against `main`.
2. Automated GitHub Actions (`.github/workflows/ci.yml`) runs Prettier, TypeScript, ESLint, `npm audit`, production `next build`, `vitest` (`173+` tests including bundle budgets), and Playwright cross-browser Chromium/Firefox/WebKit suite.
3. Vercel builds the PR Preview URL. Verify `/api/health`, `/status`, and core flows against Preview before merging PR to `main`.
4. Note on **Vercel Agent PR Review & Observability Plus Metrics**: Team `projects-f4ef` is on the Hobby plan, where automatic Vercel Agent Code Review and Observability Plus `vc metrics` dashboards require Pro/Enterprise billing upgrade. OpenTelemetry instrumentation (`src/instrumentation.ts`), redacted structured JSON logging, and `/status` alert tracking operate seamlessly across all plans.

## 4. Tested Rollback Procedure

When a production deployment introduces an error spike (`AUDIT_FAILURE_RATE_HIGH` or 5xx regression):

1. Check rollback status (read-only):
   ```bash
   vercel rollback status --project webinspect-ai --scope projects-f4ef
   vercel ls --environment production --project webinspect-ai --scope projects-f4ef
   ```
2. Verify DB schema compatibility with the target previous deployment (e.g. `dpl_DLHDGB6WAmSNRSP8cHtDpt41DgDw`).
3. Execute instant rollback:
   ```bash
   vercel rollback <previous-prod-deployment-id> --project webinspect-ai --scope projects-f4ef
   ```
4. **Restore Auto-Assignment:** Rolling back pauses Git auto-assignment to `webinspect-ai.vercel.app`. After merging a `git revert` PR cleanly to `main` and verifying the new deployment, restore automatic domain updates with:
   ```bash
   vercel promote <new-healthy-prod-deployment-url> --project webinspect-ai --scope projects-f4ef
   ```

## 5. Domain Checklist (Ask Before Buying)

- Current verified production domain: `webinspect-ai.vercel.app`.
- Always confirm pricing, renewal terms, and registrar transfer preference with the project owner before calling `buy_domain` or purchasing a custom apex domain (e.g., `webinspect.dev` / `webinspect.ai`).

## 6. Incident Triage & Alert Playbook

| Alert Code | Trigger | First Action |
|---|---|---|
| `AUDIT_FAILURE_RATE_HIGH` | 24h success `< 85%` | Inspect `vercel logs` (`logOperationalEvent`), verify target reachability / SSRF changes / Supabase health |
| `QUEUE_BACKLOG_HIGH` | Active `> 25` or stale leases `> 3` | Check `/api/audits/[auditId]/step` runtime timeouts (`maxDuration = 60`), inspect `audit_jobs` |
| `PSI_OUTAGE_RATE` | `>= 5` PSI `not_measured` | Check `PSI_API_KEY` quota limits; confirm graceful partial-audit fallback works cleanly |
| `AI_DAILY_BUDGET_ALERT` | 24h AI spend `>= $5.00` | Confirm daily per-user/guest quotas (`AI_DAILY_QUOTAS`), check `ai_explanations` cache hit rate |
