# DESIGN.md — WebInspect AI ("The Inspection Ledger")

Semantic design system specification authored with `stitch-design-taste` and grounded in [AGENTS.md](file:///d:/My%20Project/WebInspect%20AI/AGENTS.md) and [docs/design-contract.md](file:///d:/My%20Project/WebInspect%20AI/docs/design-contract.md).

## 1. Visual Atmosphere

- **Archetype**: Inspector's Working Sheet / Swiss Archival Engineering Ledger (`Density: 6/10` balanced technical data, `Variance: 6/10` asymmetric 8/4 editorial ledger split, `Motion: 2/10` crisp `120–240ms` functional feedback).
- **Editorial References (`inspo-mcp`)**: Informed by Swiss typographic specimen & catalogue layouts (`type-specimen`, `catalogue`, `specimen`, warm archival paper surfaces paired with single-hue vermilion signal accents), strictly rejecting SaaS gradient/glass templates.
- **Voice**: Precise, calm, plain. Every label names a real entity or measurement; unmeasured checks explicitly state `Not measured`.

## 2. Color Calibration

| Role | Name | Light (`Paper`) | Dark (`Carbon`) | Strict Rule |
| :--- | :--- | :--- | :--- | :--- |
| Background | Paper / Carbon | `#F4F3EE` | `#121314` | Never pure `#FFFFFF` or `#000000` |
| Surface Inset | Elevated Paper / Slate | `#ECEAE2` | `#191B1D` | Specimen blocks, empty states, margin callouts |
| Primary Text | Ledger Ink / Bone | `#16181A` | `#ECEAE3` | Headings, body, primary borders |
| Muted Text | Graphite / Ash | `#57554E` | `#A8A49B` | Metadata, timestamps, axis labels (`>= 4.5:1`) |
| Divider Rule | Hairline Rule | `#D8D5CB` | `#2C2E30` | `1px` borders, grid tracks, unmeasured hatch |
| Signal | Vermilion / Bright Signal | `#B92F18` | `#FF6A4D` | **ONLY** critical items and the main action button |
| Signal Ink | Signal Foreground | `#F4F3EE` | `#121314` | Text inside `--signal` CTA (`>= 6.0:1` AA) |

- **Severity Semantic Marks (Never Colour Alone)**:
  - `critical`: Filled diamond (`◆`) + uppercase `CRITICAL` + `--signal` border/accent
  - `high`: Solid triangle (`▲`) + `HIGH` + `--ink` border
  - `medium`: Half square (`◧`) + `MEDIUM` + `--ink-muted` border
  - `low`: Hollow circle (`○`) + `LOW` + `--rule` border
  - `not_measured`: Ruled diagonal hatch + `NOT MEASURED` + `--rule` border

## 3. Typographic Architecture

- **Primary Sans**: `Schibsted Grotesk` (`--font-schibsted-grotesk`) — headings, labels, body explanations (`max-width: 65ch`).
- **Technical Mono**: `IBM Plex Mono` (`--font-ibm-plex-mono`, weights `400`, `500`, `600`, `font-variant-numeric: tabular-nums`) — URLs, scores, rule IDs, selectors, HTML snippets, timestamps.
- **Scale & Spacing (`4px` base unit)**:
  - Score Display: `clamp(2.25rem, 4vw, 3.25rem)` / `line-height: 1.0` / `-0.03em`
  - Page `h1`: `clamp(1.5rem, 2.5vw, 2.25rem)` / `line-height: 1.15` / `-0.02em`
  - Section `h2`: `1.25rem` (`20px`) / `line-height: 1.25`
  - Body: `0.9375rem`–`1rem` (`15px–16px`) / `line-height: 1.55`
  - Technical Meta / Code: `0.75rem`–`0.8125rem` (`12px–13px`) / `line-height: 1.4`
  - Spacing Grid: `4px` (`--space-1`) through `64px` (`--space-16`), `2px` border radius (`--radius-ledger`), `box-shadow: none`.

## 4. Layout & Signature Components

- **12-Column Editorial Grid**: `max-width: 1280px`, `1px solid var(--rule)` dividers, numbered sections (`01`, `02`, `03`...), symmetric mobile padding (`16px` at `360px`).
- **Site Core (SVG)**: Vertical 6-layer specimen weighted **`25% / 25% / 20% / 10% / 10% / 10%`** (SEO 25, Performance 25, Accessibility 20, Links 10, Images 10, Content 10); damaged portions use `45deg` vermilion hatch, unmeasured layers use muted hatch; interactive hover + keyboard focus per layer + full accessible table alternative.
- **Page Field**: `1` to `500` fixed `20px × 20px` CSS Grid squares; geometric fill patterns by status; click/keyboard filters findings by page URL.
- **Margin Notes**: `4`-column annotation rail connected via `1px` horizontal pointer lines from evidence specimens on `lg+` viewports; inline ruled callout below `1024px`.
- **Quiet 3D Wireframe Sitemap**: Lazy-loaded (`next/dynamic`, `ssr: false`) architectural wireframe unfolding into pages on the landing specimen; static SVG fallback rendered automatically when `prefers-reduced-motion: reduce`, `saveData`, or low-spec hardware is detected.

## 5. Motion & Banned Patterns

- **Motion**: `140ms` fast (`--motion-fast`), `200ms` base (`--motion-base`), `cubic-bezier(0.2, 0.8, 0.2, 1)`. Compositor-only (`transform`, `opacity`, discrete colors). `prefers-reduced-motion: reduce` clamps durations to `0.01ms`.
- **Banned**: Purple/blue gradients, glassmorphism, glowing blobs, sparkle/robot icons, chat-bubble primary UI, 3-card SaaS feature rows, donut score gauges, emoji icons, filler marketing copy.
