export const LEDGER_COLOR_TOKENS = [
  {
    name: "--paper",
    role: "Primary sheet background",
    light: "#F4F3EE",
    dark: "#121314",
  },
  {
    name: "--paper-elevated",
    role: "Inset frame / callout background",
    light: "#ECEAE2",
    dark: "#191B1D",
  },
  {
    name: "--ink",
    role: "Primary text and border ink",
    light: "#16181A",
    dark: "#ECEAE3",
  },
  {
    name: "--ink-muted",
    role: "Metadata, timestamps, labels (>=4.5:1)",
    light: "#57554E",
    dark: "#A8A49B",
  },
  {
    name: "--rule",
    role: "1px hairline grid rules & unmeasured hatch",
    light: "#D8D5CB",
    dark: "#2C2E30",
  },
  {
    name: "--signal",
    role: "Critical findings & primary CTA only",
    light: "#B92F18",
    dark: "#FF6A4D",
  },
  {
    name: "--signal-ink",
    role: "Label on --signal background (>=6.0:1)",
    light: "#F4F3EE",
    dark: "#121314",
  },
] as const;

export const LEDGER_SPACING_TOKENS = [
  { token: "--space-1", value: "4px", use: "Tight badge / mark gap" },
  { token: "--space-2", value: "8px", use: "Inline icon & label spacing" },
  { token: "--space-3", value: "12px", use: "Form grid & dense table cell gap" },
  { token: "--space-4", value: "16px", use: "Mobile viewport horizontal edge" },
  { token: "--space-6", value: "24px", use: "Section padding & card inset" },
  { token: "--space-8", value: "32px", use: "Major ledger grid gutter" },
  { token: "--space-10", value: "40px", use: "Vertical section rhythm" },
  { token: "--space-16", value: "64px", use: "Hero / archival top margin" },
] as const;

export const LEDGER_TYPE_TOKENS = [
  {
    token: "--text-score",
    font: "IBM Plex Mono",
    size: "clamp(2.25rem, 4vw, 3.25rem)",
    role: "Site Core headline score",
  },
  {
    token: "--text-h1",
    font: "Schibsted Grotesk",
    size: "clamp(1.5rem, 2.5vw, 2.25rem)",
    role: "Page title",
  },
  {
    token: "--text-h2",
    font: "Schibsted Grotesk",
    size: "1.25rem (20px)",
    role: "Numbered section heading",
  },
  {
    token: "--text-body",
    font: "Schibsted Grotesk",
    size: "0.9375rem (15px)",
    role: "Explanations & margin notes (max 65ch)",
  },
  {
    token: "--text-mono",
    font: "IBM Plex Mono",
    size: "0.8125rem (13px)",
    role: "URLs, selectors, HTML snippets",
  },
  {
    token: "--text-micro",
    font: "IBM Plex Mono",
    size: "0.75rem (12px)",
    role: "Section codes, timestamps, status labels",
  },
] as const;

export const LEDGER_MOTION_TOKENS = [
  {
    token: "--motion-fast",
    value: "140ms",
    use: "Button press, focus ring, square hover",
  },
  {
    token: "--motion-base",
    value: "200ms",
    use: "Theme switch, drawer panel, toast entry",
  },
  {
    token: "--ease-ledger",
    value: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    use: "Compositor-only crisp settle",
  },
] as const;
