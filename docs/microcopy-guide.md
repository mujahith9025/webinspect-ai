# WebInspect AI — Microcopy & Error Guide (`docs/microcopy-guide.md`)

Voice: **Precise, calm, plain.** State facts, numbers, and exact next actions. Never use hype ("Supercharge", "AI magic"), blame, emojis, or vague apologies ("Oops, something went wrong").

---

## 1. Error Message Formula

Every user-facing error and warning follows a strict two-part structure:
1. **What happened** (factual cause in 1 short sentence).
2. **What to do next** (concrete actionable step).

---

## 2. Canonical Error & Status Messages

| Condition | Title / Code | Copy (What Happened + What To Do Next) |
| :--- | :--- | :--- |
| **Empty URL input** | `URL_REQUIRED` | Enter a public `http://` or `https://` website URL to inspect. |
| **Unsupported scheme** | `UNSUPPORTED_SCHEME` | Only `http://` and `https://` URLs can be inspected. Remove `ftp://`, `file://`, or `javascript:` and enter a web address. |
| **Private / SSRF target blocked** | `TARGET_BLOCKED_SSRF` | This address resolves to a private, loopback, or reserved network range and cannot be crawled. Enter a publicly reachable domain name. |
| **Malformed URL** | `INVALID_URL_SYNTAX` | The URL format is invalid. Check for typos in the domain name (for example, `https://example.com`) and submit again. |
| **Target unreachable / DNS failure** | `TARGET_UNREACHABLE` | The target host did not respond (`<status/code>`). Verify the site is live in a browser, then run the inspection again. |
| **Blocked by `robots.txt` or `403`** | `CRAWL_DISALLOWED` | `<path>` disallowed automated crawling (`robots.txt` or HTTP `403`). Those checks are marked **Not measured**; inspect publicly accessible routes or allow `WebInspectAI`. |
| **PageSpeed Insights unavailable / `429`** | `PSI_NOT_MEASURED` | PageSpeed Insights could not return telemetry (`<reason>`). Performance is recorded as **Not measured**; wait a few minutes and retry the audit. |
| **Browser sandbox quota paused** | `SANDBOX_NOT_MEASURED` | Browser rendering quota is temporarily paused, so DOM-rendered `axe-core` checks could not run. Static HTML rules completed; browser checks are marked **Not measured**. |
| **AI Gateway unavailable / `402` / `429`** | `AI_SYNTHESIS_NOT_MEASURED` | AI explanation could not run (`<reason>`). Deterministic scores and rule fix instructions remain complete below; click **Retry AI Synthesis** later. |
| **Inspection rate limit hit** | `RATE_LIMIT_REACHED` | You reached the inspection limit (`10` runs/hour or `1` active run). Wait for your current run to finish or retry in `<minutes>` minutes. |
| **Signed-out protected action** | `AUTH_REQUIRED` | Sign in to save inspection history, compare past runs, or create share links. Public sample reports remain readable without signing in. |
| **Database / network save failure** | `SAVE_FAILED` | Your changes could not be saved to Supabase. Keep this tab open and retry in a few seconds. |
| **404 Route / Run not found** | `NOT_FOUND` | No ledger sheet or inspection run exists at this address. Return to the Intake Ledger or open your saved Inspection Archive. |

---

## 3. Standard UI State Labels

- **Idle / Empty**: `"No inspection run selected — enter a public URL or inspect the clearly labelled SAMPLE report."`
- **Loading (Skeleton)**: `"Loading ledger sheet..."` (always paired with geometry-matched skeleton rows; never generic spinning icons alone).
- **Partial Run**: `"Partial inspection complete — <X> of <Y> layers measured; unmeasured checks marked explicitly."`
- **Sample Stamp**: `"SAMPLE REPORT — ILLUSTRATIVE FIXTURE (NOT A LIVE CRAWL)"` (must appear prominently on the landing page sample preview).
- **Unmeasured Badge**: `"NOT MEASURED"` (never `"PASSED"`, `"N/A"` without reason, or `0/100`).
