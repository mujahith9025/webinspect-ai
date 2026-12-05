# WebInspect AI — The Inspection Ledger

Deterministic website inspection ledger that audits public web origins across **Technical SEO**, **Performance & Core Web Vitals**, **Accessibility (WCAG 2.2 AA)**, **Broken Links**, **Images**, **Content**, and **Passive Security Hygiene**, backed by selector-level evidence, weighted health scoring (`25 · 25 · 20 · 10 · 10 · 10`), and strictly grounded AI reporting.

---

## Core Architecture

- **Framework:** Next.js 16.5 (App Router, Turbopack, `cacheComponents`, Partial Prefetching) + TypeScript + Tailwind CSS v4
- **Database, Auth & Storage:** Supabase Postgres (RLS on every user table), Supabase Auth (Magic Link + Google OAuth), Supabase Realtime, and private Storage buckets (`audit-screenshots`, `audit-reports`)
- **Crawler & Headless Sandbox:** Socket-pinned SSRF-guarded crawler (`src/features/crawler/guard.ts`), `robots-parser`, sitemap discovery, Cheerio static extraction, Playwright / `@vercel/sandbox` dynamic telemetry + `axe-core` accessibility probing
- **Performance & Scoring:** PageSpeed Insights API with runtime caching, Lab vs CrUX Field separation, deterministic formula `max(0, 100 - sum(penalty * reach))`
- **Grounded AI & Reporting:** Vercel AI Gateway (`ai` SDK v7, `Output.object`) with strict evidence delimiters (`<untrusted_crawled_content>`), deterministic fallback when AI credentials are absent, B&W archival PDF export (`pdf-lib`), and SHA-256 hashed expiring/revocable `noindex` share links (`/r/[token]`)
- **Observability & Security:** Vercel BotID + hashed-IP rate limiting, strict CSP & HSTS headers, OpenTelemetry (`@vercel/otel` + `@opentelemetry/api`), sanitized JSON logs, `@vercel/functions` `metric()`, and `/status` monitoring alerts

---

## Quick Start (Local Development)

```bash
npm install
npx playwright install chromium firefox
```

Create `.env.local`:

```env
NEXT_PUBLIC_SUPABASE_URL="https://<your-project>.supabase.co"
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="<publishable-key>"
SUPABASE_SECRET_KEY="<service-role-secret>"
GUEST_TOKEN_SECRET="<random-32+-char-hmac-secret>"
NEXT_PUBLIC_SITE_URL="http://localhost:3000"
# Optional production keys (graceful Not-measured / fallback without them):
# PSI_API_KEY="..."
# AI_GATEWAY_API_KEY="..."
# OPS_ALERT_WEBHOOK_URL="https://..."
```

Run checks and start dev server:

```bash
npm run dev
npm run typecheck
npm run lint
npm test
npm run build
npm run test:e2e
```

---

## Documentation Index

- [User Guide](docs/user-guide.md) (also served live at `/help`)
- [API Notes & Endpoints](docs/api-notes.md)
- [Production Release, Backups & Rollback Runbook](docs/production-runbook.md)
- [Demo Kit & Academic Report Outline](docs/demo-kit.md)
- [Phase 8 Security, Quality, Load & Design Report](docs/phase8-security-quality-test-report.md)
- Public Ledger Pages: `/status`, `/help`, `/bot`, `/privacy`, `/terms`, `/rules`, `/design`
