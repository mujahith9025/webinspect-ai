# WebInspect AI — Design Contract ("The Inspection Ledger") (`docs/design-contract.md`)

Authority hierarchy: This contract from [AGENTS.md](file:///d:/My%20Project/WebInspect%20AI/AGENTS.md) is supreme. Design skills apply in order **`design-taste-frontend` → `uiux-designer` → `high-end-visual-design`**; any skill recommendation that conflicts with this document (such as glassmorphism, rounded `2rem` cards, purple/blue gradients, or >`240ms` motion) is rejected.

---

## 1. Visual Identity & Design Tokens

The interface reads like an **inspector's working sheet** — high-craft typographic precision, ruled divisions, honest numerals, and zero SaaS decoration.

### 1.1 Colour Tokens

| Token | Paper (Light) | Carbon (Dark) | Strict Usage Rule |
| :--- | :--- | :--- | :--- |
| `--paper` (Surface) | `#F4F3EE` | `#121314` | Primary sheet background |
| `--paper-elevated` | `#ECEAE2` | `#191B1D` | Inset specimen frames, empty states, callouts |
| `--ink` (Primary Text) | `#16181A` | `#ECEAE3` | Headings, body copy, primary borders |
| `--ink-muted` | `#57554E` | `#A8A49B` | Section labels, metadata, timestamps (`>= 4.5:1` contrast) |
| `--rule` (Hairlines) | `#D8D5CB` | `#2C2E30` | `1px` dividers, table rules, unmeasured hatch lines |
| `--signal` (Vermilion) | `#B92F18` | `#FF6A4D` | **ONLY** critical items and the single primary action button |
| `--signal-ink` | `#F4F3EE` | `#121314` | Button label on `--signal` (`>= 6.0:1` AA contrast in both themes) |

### 1.2 Typography & Numerals
- **Display & UI Sans**: `Schibsted Grotesk` (`--font-schibsted-grotesk`), loaded via `next/font/google`.
- **Technical & Evidence Mono**: `IBM Plex Mono` (`--font-ibm-plex-mono`, weights `400`, `500`, `600`) for URLs, scores, rule IDs, CSS selectors, code snippets, and timestamps (`font-variant-numeric: tabular-nums`).
- **Large Confident Numerals**: Overall health score (`32px–48px`), section indices (`01`, `02`, `03`...), and category weights rendered with crisp tabular alignment.

### 1.3 Layout, Geometry & Motion
- **Grid**: 12-column editorial grid (`max-width: 1280px`), `1px` hairline rules, numbered sections, side-column margin annotations, generous breathing room.
- **Corner Radius**: `2px` (`--radius-ledger`) everywhere. **Almost no shadows** (`box-shadow: none`).
- **Motion**: Strictly `120–240 ms` (`140ms` fast / `200ms` base), GPU-composited properties only (`transform`, `opacity`, discrete surface colors). Respects `@media (prefers-reduced-motion: reduce)`.

### 1.4 Explicitly Banned Elements
- Purple or blue gradients
- Glassmorphism / `backdrop-filter` blur surfaces
- Glowing blobs or ambient mesh orbs
- Sparkle (`✨`) or robot icons
- Chat bubbles as the main UI
- Identical three-card marketing feature rows
- Donut or circular gauge score charts
- Emoji icons anywhere in UI
- Filler marketing copy ("Supercharge your site", "AI-powered magic", etc.)

### 1.5 Accessibility (WCAG 2.2 AA)
- Keyboard-first navigation: visible `2px` focus rings (`--signal`), skip-to-content link, full arrow/tab navigation for **Page Field** and **Findings**.
- Tap/click targets `>= 44px` height on interactive buttons, inputs, tabs, and filters.
- **Status never shown by colour alone**: every status combines explicit text (`Passed`, `Warnings`, `Critical`, `Not measured`) with a distinct geometric/hatched fill pattern.
- Responsive from `360px` mobile (single-column stacked ledger, `0px` horizontal overflow) up to `1440px+` desktop (12-column split with side Margin Notes).

---

## 2. Three Signature Elements

1. **Site Core (`02 // SITE CORE`)**:
   - One vertical core sample composed of 6 stacked layers sized proportionally to category weights: **SEO (20%)**, **Performance (20%)**, **Accessibility (20%)**, **Links (15%)**, **Images (10%)**, **Content (15%)**.
   - Damaged/deducted fraction of a measured layer renders with diagonal vermilion hatching (`hatch-damaged`); unmeasured layers render with muted hairline hatching (`hatch-unmeasured`) and an explicit `"NOT MEASURED"` badge.
2. **Page Field (`03 // PAGE FIELD`)**:
   - Every discovered/crawled page is a `20px × 20px` square in a fixed-cell matrix.
   - Distinct fill patterns indicate state without color dependency: solid ink (`passed`), 45° diagonal hatch (`warnings`), cross-hatch (`critical`), ruled muted hatch (`not_measured`), dashed outline (`queued`), elevated outline (`crawling`).
   - Updates live during the crawl via coalesced Realtime deltas (`CLS = 0`).
3. **Margin Notes (`04 // MARGIN NOTES`)**:
   - Desktop renders a dedicated right-hand margin column (`4 cols`) connected by a `1px` horizontal hairline pointer directly from the inspected evidence / selected finding in the left column (`8 cols`).
   - Mobile (`< 1024px`) collapses cleanly below or inline as an expandable ruled annotation block with zero overlap.

---

## 3. Screen Inventory

| Screen / Route | Purpose | Key Regions & Signature Elements | Target Version |
| :--- | :--- | :--- | :--- |
| **`/` — Sheet 00: Intake & Readiness** | Entry ledger to validate/launch a URL inspection + check real system readiness | Masthead (`SHEET 00`, Paper/Carbon toggle), `01 // Target Intake` form, `02 // Site Core` preview, `03 // Page Field` key, `04 // Margin Notes` contract, `05 // Runtime Readiness` table | Phase 0 / v1 |
| **`/runs/[id]` — Live & Completed Inspection Ledger** | Full single-run workspace showing live crawl progress, scores, evidence, ranked fixes, and AI synthesis | Run header (`targetUrl`, timestamp, export/share actions), **Site Core** (6 layers), live **Page Field** matrix, ranked **Findings Table** (`ruleId`, `severity`, `confidence`, `effort`, `selector`, `snippet`, `evidence`), **Margin Notes** pane (AI clusters + `whyItMatters` + `howToFix` + code patch draft) | Phase 1–3 / v1 |
| **`/history` — Inspection Archive & Site Trends** | Authenticated ledger of inspected sites, historical runs, and score deltas | Site selector/search, chronological run ledger table (`IBM Plex Mono` scores/dates), compare-two-runs diff view, delete/re-run actions | Phase 4 / v1 |
| **`/auth` — Sign In / Account Session** | Minimalist Paper/Carbon authentication sheet (Supabase Auth) | Email/password + magic link / OAuth sheet matching Ledger hairline rules (no marketing hero) | Phase 1–2 / v1 |
| **`/share/[token]` — Read-Only Public Report** | Tokenized immutable ledger snapshot shareable with clients/teams | Read-only **Site Core**, **Page Field**, ranked findings, and Margin Notes (zero private account data) | Phase 4 / v1 |
| **`/schedules` — Automated Re-Inspections** | Configure recurring inspection cadences & email/webhook alerts | Site cadence table, threshold triggers, recent scheduled execution log | v2 |

---

## 4. Core User Journeys

### Journey 1: URL Intake to First Inspection (New or Returning User)
1. User lands on `/` (**Sheet 00**) and types a URL into `01 // Target Intake`.
2. Client validates format; on submit, `POST /api/inspections` runs the server SSRF/DNS guard. Invalid/private URLs display an inline vermilion ledger error without leaving the page.
3. Valid requests redirect to `/runs/[id]`. **Page Field** pre-allocates `queued` squares; squares fill live as pages complete.
4. Deterministic scoring populates **Site Core** (`0–100` across measured layers; any failed check stays `"not measured"`).
5. **Margin Notes** streams AI-grouped root causes and fix drafts beside the ranked findings (or shows deterministic templates + `"not measured"` notice if AI Gateway is unavailable).

### Journey 2: Evidence-to-Fix Debugging (Developer / Student)
1. User filters the ranked findings ledger on `/runs/[id]` by category (`accessibility`, `seo`, etc.) or severity (`critical`).
2. User clicks or arrows (`Enter`) onto a finding row to inspect its exact `selector`, `snippet`, and `evidence`.
3. The **Margin Notes** pointer highlights the paired explanation (`whyItMatters`, `howToFix`, and before/after code diff patch).

### Journey 3: Longitudinal Tracking & Sharing (Owner / Agency / Institution)
1. Authenticated user opens `/history`, selects a site, and compares the latest run against a prior run's **Site Core** layer scores.
2. User exports a structured JSON/Markdown report or generates a `/share/[token]` link for a stakeholder.

### Journey 4: Honest Degradation Under Quota or Target Blocks
1. If a target blocks headless Chromium, returns `403`, or a Hobby quota pauses (e.g., Sandbox or PSI), the run still finishes remaining deterministic layers cleanly.
2. Unmeasured categories/pages render hatched with explicit `"not measured"` status and reason — preserving full user trust.
