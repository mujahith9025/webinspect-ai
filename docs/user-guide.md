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
