# WebInspect AI — V3 Demo Kit & Academic Report Guide

## Part A: Owned-Site Live Demo Audit Profile

- **Recommended Owned Demo Target:** `https://webinspect-ai.vercel.app` (or a staging static HTML fixture hosted under your own domain) — never run unprompted live load demos against third-party domains.
- **Core Flows Demonstrated (Versions 1, 2 & 3):**
  1. **Intake Validation (`/`):** Demonstrates instant SSRF rejection (`http://127.0.0.1`, `http://169.254.169.254`) vs valid queueing of an owned public URL.
  2. **Live Crawl & Deterministic Workspace (`/audit/[auditId]`, `/overview`, `/issues/[ruleId]`):** Shows Page Field squares filling live, Site Core (`25/25/20/10/10/10`), Ruled CWV scales with honest `Not measured` states, Dev View / Simple View toggle, `⌘K` command search, and `Verify Single Fix`.
  3. **Version 2 Operations (`/schedules`, `/alerts`, `/structure`, `/ai-readiness`):** Demonstrates recurring `Asia/Kolkata` schedules, multi-channel alert rules & `/unsubscribe`, BFS click-depth architectural plan + accessible Tree Table, and standalone RFC 9309 AI Search Readiness matrix.
  4. **Version 3 Intelligence, Agency Portfolios & Branded Portal (`/ask`, `/portfolio`, `/team`, `/reports`, `/r/[token]`):** Demonstrates grounded Enquiry Sheet Q&A with unconfirmed Action Drafts, paginated Client Portfolio Register enforcing `client_viewer` folder isolation, branded multi-template dossier (`Executive`/`Developer`/`Progress`) with locked **Method & Limitations** and `Pending Approval` workflow, and read-only Client Portal (`Static SVG` + optional Three.js fallback).
  5. **ML Consent Gate & Production Telemetry (`/settings#ml-data-gate`, `/status`):** Demonstrates opt-in/opt-out instant purge, honest dashed/hatched `"NOT ENOUGH DATA · OFF"` ML placeholder grammar, and live 24h AI quality, ML drift, cost/quota telemetry & `Run Synthetic Alert Test`.

---

## Part B: 7-Minute End-to-End Demo Script (V1 -> V3)

- **0:00 – 1:00 | Design Contract & Security Gate (`/`):** Show the Swiss archival Inspection Ledger, test an SSRF block (`http://169.254.169.254`), and inspect `https://webinspect-ai.vercel.app`.
- **1:00 – 2:15 | Live Crawl & Deterministic Scoring (`/audit/[auditId]`, `/overview`, `/issues/[ruleId]`):** Walk through Site Core weighted layers, `Not measured` transparency, and `Verify Single Fix` plus grounded `draft - review` AI Margin Notes.
- **2:15 – 3:30 | V2 Automation & Architecture (`/schedules`, `/alerts`, `/structure`, `/ai-readiness`):** Highlight scheduled audit slot deduplication, GitHub issue work order preview (`awaiting_verification`), interactive Site Structure click-depth map/table parity, and unpenalized AI Search Readiness.
- **3:30 – 5:00 | V3 Teams, Enquiry Sheet & Branded Client Portal (`/portfolio`, `/ask`, `/reports`, `/r/[token]`):** Filter the paginated Client Portfolio Register, ask *"What should we fix first?"* on `/ask` (showing read-only tool citations + unconfirmed client email draft), inspect custom WCAG AA contrast checks + locked **Method & Limitations** in `/reports`, download B&W PDF, and revoke an expiring `/r/[token]` link live.
- **5:00 – 6:15 | ML Honest Data Gate (`/settings#ml-data-gate`, `/history`):** Toggle opt-in/opt-out (`0` live records purged on opt-out) and show dashed/hatched `"NOT ENOUGH DATA · OFF"` anomaly/priority cards that never touch Site Core scores.
- **6:15 – 7:00 | Production Hardening & Rollback Readiness (`/status`, `/terms`, `/privacy`):** Review V1+V2+V3 telemetry (`AI Quality`, `ML Drift`, `Combined AI Cost & Org Quotas`), fire `Run Synthetic Alert Test`, and note CI quality gates & `rollback_v3_to_v2.sql`.

---

## Part C: Complete Academic & Technical Report

The full technical evaluation report is maintained in [docs/academic-report.md](file:///d:/My%20Project/WebInspect%20AI/docs/academic-report.md), covering system architecture, deterministic scoring & empirical ML data gating, multi-tenant RLS isolation, security verification, performance/accessibility evaluation, and honest platform limitations.
