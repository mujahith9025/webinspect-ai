# WebInspect AI — API Notes

All mutation and user data endpoints enforce Supabase session auth (`auth.getUser()`) or HMAC-verified guest tokens (`wi_guest_token`) alongside server-side SSRF and Zod input validation. Error responses consistently use structured JSON:

```json
{
  "error": "ERROR_CODE",
  "happened": "Plain explanation of what occurred.",
  "nextAction": "Clear corrective action for the caller."
}
```

## Public & Operational Endpoints

| Method & Path | Purpose | Auth / Guards |
|---|---|---|
| `GET /api/health` | Subsystem readiness (`supabase-public`, `supabase-server`, `guest-cookie-hmac`, `ai-gateway`, `pagespeed-api`) | Public, `no-store` |
| `GET /api/monitoring` | Sanitized 24h operational metrics (audit success rate, p95 duration, queue depth, PSI/AI fallbacks, 24h AI spend, SLO alerts) | Public (redacted), `no-store` |
| `POST /api/monitoring` | Evaluates alert thresholds / fires a synthetic alert to `usage_events` and optional webhook | Session or valid guest cookie |

## Inspection Intake & Execution

| Method & Path | Purpose | Auth / Guards |
|---|---|---|
| `GET /api/audits/guest` | Returns guest audit quota usage (`1` audit / `10` pages cap) | Guest cookie |
| `POST /api/audits/guest` | Queues a guest inspection (`{ url }`) and sets signed `wi_guest_token` cookie | BotID check + HMAC IP hourly rate limit + SSRF check |
| `GET, POST /api/projects` | List / create tracked projects (`{ name, origin }`) | Authenticated session + SSRF check |
| `POST /api/audits` | Queue member audit (`{ projectId, maxPages, maxDepth }`) | Authenticated owner |
| `POST /api/audits/[auditId]/step` | Executes bounded crawl/analyze/score batch (`{ batchSize: 1..5 }`, `maxDuration = 60s`) | Owner or matching guest |
| `POST /api/audits/[auditId]/cancel` | Marks active crawl as cancelling / cancelled cleanly | Owner or matching guest |
| `POST /api/audits/[auditId]/rerun` | Starts a follow-up audit on the same target | Authenticated owner |
| `POST /api/audits/claim` | Transfers guest audits into the signed-in user's account | Authenticated session |

## Workspace, Grounded AI & Reporting

| Method & Path | Purpose | Auth / Guards |
|---|---|---|
| `PATCH /api/findings/[findingId]` | Updates finding status (`open`, `fixed`, `ignored` with mandatory reason) | Owner or matching guest |
| `POST /api/findings/bulk` | Bulk updates finding resolution states | Owner or matching guest |
| `POST /api/findings/[findingId]/verify` | Single-URL live re-verification for a finding | Owner or matching guest |
| `POST /api/ai/explain` | Grounded finding explanation, `draft - review` fix draft, or executive summary (`mode`) | BotID check + SHA-256 cache + daily quota + owner/guest auth |
| `POST /api/ai/feedback` | Records `helpful` boolean + optional note on cached AI explanation | Owner or matching guest |
| `GET /api/reports/[auditId]/pdf` | Streams generated B&W multi-page PDF (`X-Robots-Tag: noindex`) and archives to `audit-reports` | Owner or matching guest |
| `GET, POST /api/reports/share` | Lists or creates expiring revocable `/r/[token]` share links | Owner or matching guest |
| `DELETE /api/reports/share/[shareId]` | Immediately revokes an active share link | Owner or matching guest |
