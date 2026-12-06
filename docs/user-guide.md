# WebInspect AI — User Guide

## 1. Running Your First Inspection

1. Open `/` (`01 Intake`) and enter a public URL (`http://` or `https://`).
2. **SSRF Boundary:** Private IPs (`127.0.0.1`, `10.0.0.0/8`, `169.254.169.254`, link-local IPv6), embedded credentials (`user:pass@`), and non-standard ports are blocked cleanly before network dispatch.
3. **Guest Mode vs Signed-In Account:**
   - Guests get **1 audit capped at 10 pages** tracked by an `HttpOnly` HMAC-signed cookie (`wi_guest_token`).
   - Sign in on `/sign-in` (Magic Link or Google OAuth) to claim your guest audit into a permanent project and run audits up to 50 pages / depth 5.

## 2. Reading the Inspection Workspace (`/overview`, `/issues`, `/pages/[slug]`)

- **Simple View vs Developer View:** Toggle in the header (`Dev View` / `Simple View`). Developer view exposes DOM CSS selectors, HTML snippets, HTTP response headers, and draft code patches.
- **Command Palette:** Press `⌘K` (macOS) or `Ctrl+K` (Windows/Linux) anywhere to jump to any sheet or rule ID.
- **Site Core & Weights:**
  - Technical SEO: **25%**
  - Performance (Lighthouse Lab): **25%**
  - Accessibility (WCAG 2.2 AA automated): **20%**
  - Broken Links: **10%**
  - Images: **10%**
  - Content: **10%**
  - Security Hygiene HTTP header checks are **informational (0 weight)**.
- **Not Measured Transparency:** Missing PageSpeed or sandbox checks are visibly hatched and labelled `Not measured` — remaining measured weights re-normalize proportionally.

## 3. Verifying Fixes & Exporting Reports (`/reports`)

- **Verify Single Fix:** On any Finding Detail page (`/issues/[ruleId]`), deploy your fix and click **Verify Single Fix** to re-probe that URL immediately.
- **Grounded AI Explanation Margin Note:** Click **Explain Finding** or **Draft Fix** (`title`, `meta_description`, `alt_text`, `structured_data`). All AI proposals carry `draft - review` and cite exact stored evidence fragments.
- **B&W PDF & Expiring Private Shares:** On `/reports`, download the multi-page archival PDF or issue an expiring share link (`/r/[token]`) marked `noindex, nofollow, noarchive`. Click **Revoke Link** at any time to terminate external access immediately.

## 4. Scheduled Audits, Alerts & Digests (`/schedules`, `/alerts`)

- **Schedules (`SHEET 13`):** Configure daily, weekly, or monthly audits per saved project in your chosen timezone (defaults to `Asia/Kolkata`). View upcoming slots and completed, missed, or failed historical marks on the ruled calendar sheet.
- **Quotas & Failure Protection:** Active schedules enforce per-user schedule limits (`MAX_ACTIVE_SCHEDULES_PER_USER = 5`) and never overlap two active audits on the same project. Repeated consecutive failures (`3`) auto-pause the schedule with an alert explaining why.
- **Noise-Controlled Alert Rules (`SHEET 14`):** Track score drops (default 10+ points), new critical issues, new broken links, confirmed unreachable sites (verified via retry), and worsened Core Web Vitals ratings — only comparing audits with matching scoring version and similar page coverage, with Lighthouse version bumps flagged cleanly.
- **Channels & Unsubscribe:** Route alerts to the in-app logbook inbox, email, HMAC-signed webhooks, or opt-in Slack/Discord channels (including weekly digests). Every outbound delivery includes one-click unsubscribe (`/unsubscribe`) and retry logs.

## 5. Turn Findings Into GitHub Issues (`/settings`, `/issues`)

- **User-Owned GitHub Connection:** Connect your own GitHub account via OAuth / GitHub App on `/settings` using least-privilege permissions (`issues` write, repository `metadata` read) and map one repository per project. Disconnecting deletes stored tokens immediately.
- **Work Order Preview & Export:** On `/issues` or `/issues/[ruleId]`, open **Export to GitHub Work Order** to inspect the exact title, severity, escaped evidence snippet, steps to fix, and optional stored-evidence AI rewrite (`labelled as AI`) before creating issues (`single`, `grouped`, or `batch`). Exporting from a private audit to a public repository requires explicit confirmation.
- **Deduplication & Webhook Sync:** Each rule/project uses a deterministic fingerprint so repeat exports link to the existing GitHub issue (`GH #number`). Closing the GitHub issue triggers verified webhook sync moving the finding to **`awaiting_verification`** — only **Verify Single Fix** (or a fresh passing audit) marks it **`fixed`**.

## 6. Site Structure Map (`/structure`, `SHEET 15`)

- **Architectural Depth Plan:** Visualizes discovered URLs across click-depth columns (`0`..`5+`) grouped by folder blocks, distinguishing hubs, dead ends, deep pages, redirecting links, and sitemap orphan candidates (clearly noting uncertainty when a crawl page limit was reached).
- **Accessible Tree Table Default:** Toggle overlays (`Health`, `Severity`, `HTTP Status`, `Word Count`), inspect inbound/outbound page neighbors, compare two audits (`Added` / `Removed` / `Moved`), review rule-based internal linking suggestions, export SVG/PNG/CSV, or use the keyboard/screen-reader Tree Table view (default on mobile).

## 7. AI Search Readiness (`/ai-readiness`, `SHEET 16`)

- **Documented Standards vs Experimental Conventions:** Evaluates `robots.txt` access per documented AI crawler split by purpose (`search`, `user_request`, `training`) using RFC 9309 precedence, `<meta name="robots">` / `X-Robots-Tag` snippet directives (`noindex`, `nosnippet`, `max-snippet`, `data-nosnippet`), pre-JS static HTML vs JS-rendered DOM content diffs, JSON-LD visible content matches, and clarity signals.
- **Strict Separation & Zero Ranking Promises:** AI Search Readiness is a standalone checklist and never alters your numeric `SiteCore` health score. Optional files like `/llms.txt` are labelled `EXPERIMENTAL · NO PENALTY`, and `robots.txt` drafts generated in the workbench are **never applied automatically**.

## 8. Ask Your Audit (`/ask`, `SHEET 17`)

- **Enquiry Sheet (Not a Chat Window):** Ask plain-language questions such as *"What should we fix first?"*, *"Why did the score change?"*, or *"Which pages share a problem?"*. Questions appear as headings, answers render as numbered entries, and citations anchor directly to **Margin Evidence** linking each rule and URL.
- **Fixed Typed Read-Only Tools & Row Level Security:** Answers are backed strictly by four parameterized tools (`getFindings`, `getPages`, `getScores`, `getComparisons`) scoped by Supabase Row Level Security. Free-form SQL and prompt overrides are blocked automatically, and missing or unmeasured facts respond explicitly with *"the audit does not show this"*.
- **Unconfirmed Action Drafts & Team Chat:** Each enquiry can generate a draft **Task List**, **Fix Plan**, or **Client Email**. Nothing is ever sent or modified without your explicit confirmation checkbox and button click. Linked Slack/Discord workspaces can invoke signed `/api/chat/ask` requests under the channel owner's exact RLS scope.

## 9. Teams & Client Portfolios (`/portfolio`, `/team`, `SHEET 18–19`)

- **Organizations & Roles:** Create a free `$0/month` organization or accept an invitation link on `/team`. Roles are enforced at every PostgreSQL table, Storage bucket path, API route, and Ask Your Audit tool: `owner`, `admin`, `analyst`, and folder-scoped read-only `client_viewer` (who can only view explicitly assigned client folders).
- **Portfolio Register (`/portfolio`, `SHEET 18`):** Displays one ruled row per client folder with a miniature 6-layer Site Core SVG, aggregate health score, change vs previous audit, critical issue count, next scheduled audit, tags, and open tasks.
- **Safe Personal Project Migration, Tasks & Lifecycle (`/team`, `SHEET 19`):** Transfer personal websites alongside their audits, findings, pages, and enquiries into an organization folder without data loss; track tasks with due dates and chronological activity logs; export full organization JSON archives; transfer ownership; or delete an organization by exact-name confirmation. Free-plan quotas (`5` members, `10` websites, `40` monthly audits, `100` monthly AI enquiries) are enforced natively in Postgres with zero billing integration.

## 10. Branded Reporting & Client Portal (`/reports`, `/r/[token]`)

- **Agency Brand Kit & WCAG Contrast Validation:** Configure agency name, sanitized `.svg` or `.png` logo stored in private Supabase Storage, custom cover headline, footer copy, custom method note, and hex accent verified automatically against WCAG 2.2 AA contrast ratios (`>= 4.5:1` on archival paper `#F4F3EE`).
- **Three Templates & Section Builder:** Switch between **Executive**, **Developer**, and **Progress** dossiers and reorder/toggle sections live. **Method & Limitations** remains permanently locked and visible in every template and exported multi-page PDF.
- **Scheduled Approvals, Custom Domains & Client Portal:** Scheduled branded reports stage privately as `pending_approval` and never email or publish before an explicit **Approve** action. Optional custom agency domains verify ownership via DNS TXT (`_webinspect-verify.<domain>`), enforce strict `Cache-Control: private, no-store` tenant isolation headers, and serve a read-only **Client Portal** (`/r/[token]`) with optional Three.js 3D Site Core cover (`Static SVG` fallback), stakeholder comments, and action acknowledgements.

## 11. ML Consent, Anonymized Datasets & Honest Data Gate (`/settings#ml-data-gate`)

- **Opted Out by Default & Immediate Purge:** All accounts default to `opted_in = false`. Signed-in users can opt in or opt out at any time on `/settings#ml-data-gate`. Opting out immediately deletes every `ml_dataset_samples` row associated with the user account.
- **Anonymization & Quality Filtering (`ds-v1.0.0`):** Plaintext URLs, HTML markup, CSS selectors, and email addresses are stripped before persistence; domain names and subjects are stored only as keyed HMAC-SHA256 digests, and `localhost`/private/`.example` targets are flagged as excluded from real-world readiness thresholds.
- **Strict Release Gate & Honest Visual Grammar:** No predictive model (`anomaly_detector`, `content_clusterer`, `priority_tuner`) is released until consented counts clear minimum hosts/samples, beat a simple baseline on held-out domains, and pass the global off-switch (`ml-predictions-enabled`). Unreleased predictions render strictly with dashed outlines, diagonal hatch patterns, and `"NOT ENOUGH DATA · OFF"` status without ever changing findings or Site Core scores.
