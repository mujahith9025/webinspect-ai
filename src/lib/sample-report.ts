import type { PersistedLinkRow } from "@/features/crawler/jobs";
import type {
  CrawledPageSummary,
  Finding,
  InspectionRunSummary,
  PageCrawlStatus,
} from "@/types/inspection";

export const SAMPLE_ORIGIN = "https://northwind-press.example";

export const SAMPLE_FINDINGS: Finding[] = [
  {
    ruleId: "A11Y-004",
    category: "accessibility",
    severity: "critical",
    confidence: "high",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/checkout`,
    selector: "form#order-form button.icon-submit",
    snippet:
      '<button class="icon-submit" type="submit"><svg width="16" height="16"/></button>',
    evidence: 'Interactive <button> has empty accessible name (computed name: "").',
    whyItMatters:
      "Screen-reader and voice-control users hear only 'button' with no action label, blocking checkout completion.",
    howToFix:
      "Add a descriptive aria-label or visually hidden text inside the submit button.",
    codePatch: {
      language: "html",
      before: '<button class="icon-submit" type="submit"><svg/></button>',
      after:
        '<button class="icon-submit" type="submit" aria-label="Complete order"><svg aria-hidden="true"/></button>',
    },
  },
  {
    ruleId: "SEO-001",
    category: "seo",
    severity: "critical",
    confidence: "high",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/catalog/field-manuals`,
    selector: 'head > link[rel="canonical"]',
    snippet:
      '<link rel="canonical" href="http://localhost:3000/catalog/field-manuals">',
    evidence:
      "Canonical link points to localhost instead of the public production origin.",
    whyItMatters:
      "Search crawlers may de-index or misattribute canonical signals when canonical URLs point to non-routable hosts.",
    howToFix:
      "Generate canonical href values from NEXT_PUBLIC_SITE_URL or the verified request origin.",
    codePatch: {
      language: "html",
      before:
        '<link rel="canonical" href="http://localhost:3000/catalog/field-manuals">',
      after:
        '<link rel="canonical" href="https://northwind-press.example/catalog/field-manuals">',
    },
  },
  {
    ruleId: "PERF-012",
    category: "performance",
    severity: "high",
    confidence: "high",
    effort: "moderate",
    pageUrl: `${SAMPLE_ORIGIN}/catalog`,
    selector: "main > section.hero img.cover",
    snippet: '<img src="/media/cover-raw.png" width="1600" height="900">',
    evidence: "LCP element measured at 3,420 ms on mobile (payload 1.48 MB PNG).",
    whyItMatters:
      "Oversized uncompressed PNG hero images delay Largest Contentful Paint past the 2.5 s threshold.",
    howToFix:
      "Serve responsive WebP/AVIF via next/image and mark the primary hero image with fetchpriority='high'.",
    codePatch: {
      language: "html",
      before: '<img src="/media/cover-raw.png" width="1600" height="900">',
      after:
        '<img src="/media/cover-raw.avif" width="1600" height="900" fetchpriority="high" decoding="async">',
    },
  },
  {
    ruleId: "LNK-007",
    category: "links",
    severity: "high",
    confidence: "high",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/archive/2025`,
    selector: 'nav.archive-years a[href="/archive/2024-index"]',
    snippet: '<a href="/archive/2024-index">2024 Index</a>',
    evidence: "Internal link returned HTTP 404 Not Found on HEAD/GET verification.",
    whyItMatters:
      "Broken internal navigation strands visitors and wastes crawl budget on dead endpoints.",
    howToFix:
      "Update the link target to /archive/2024 or add a permanent 301 redirect in vercel.ts.",
  },
  {
    ruleId: "IMG-003",
    category: "images",
    severity: "medium",
    confidence: "high",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/catalog`,
    selector: "ul.edition-grid li:nth-child(3) > img",
    snippet: '<img src="/media/monograph-03.webp">',
    evidence:
      "Image element is missing alt attribute and explicit width/height attributes.",
    whyItMatters:
      "Missing dimensions trigger Cumulative Layout Shift during load, and missing alt blocks non-visual comprehension.",
    howToFix:
      "Supply intrinsic width/height attributes and concise alt text describing the edition cover.",
  },
  {
    ruleId: "SEO-009",
    category: "seo",
    severity: "medium",
    confidence: "medium",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/pricing`,
    selector: "head > title",
    snippet: "<title>Northwind Press</title>",
    evidence:
      "Title matches homepage title verbatim across 4 distinct routes (15 chars).",
    whyItMatters:
      "Duplicate page titles reduce search snippet clarity and make browser tabs indistinguishable.",
    howToFix:
      "Assign unique route-specific titles following '<Page Topic> — Northwind Press'.",
  },
  {
    ruleId: "A11Y-019",
    category: "accessibility",
    severity: "medium",
    confidence: "high",
    effort: "moderate",
    pageUrl: `${SAMPLE_ORIGIN}/docs/print-spec`,
    selector: "article.spec-body > h4.subhead",
    snippet: '<h4 class="subhead">Paper stock tolerances</h4>',
    evidence:
      "Heading level jumps directly from <h1> to <h4> without intermediate <h2>/<h3>.",
    whyItMatters:
      "Screen-reader heading navigation relies on sequential hierarchy to understand document structure.",
    howToFix:
      "Change <h4 class='subhead'> to <h2> and apply utility sizing classes separately.",
  },
  {
    ruleId: "LNK-011",
    category: "links",
    severity: "low",
    confidence: "medium",
    effort: "quick",
    pageUrl: `${SAMPLE_ORIGIN}/about`,
    selector: 'footer a[href^="https://press-partner"]',
    snippet: '<a href="https://press-partner.example/spec">Click here</a>',
    evidence:
      "Generic anchor text ('Click here') provides no destination context out of flow.",
    whyItMatters:
      "Link lists scanned by assistive tech become ambiguous when anchors say 'Click here' or 'Read more'.",
    howToFix:
      "Replace with descriptive link text such as 'Read press partner print specifications'.",
  },
];

const SAMPLE_PATHS: readonly {
  path: string;
  status: PageCrawlStatus;
  http: number | null;
}[] = [
  { path: "/", status: "passed", http: 200 },
  { path: "/catalog", status: "warnings", http: 200 },
  { path: "/catalog/field-manuals", status: "critical", http: 200 },
  { path: "/checkout", status: "critical", http: 200 },
  { path: "/pricing", status: "warnings", http: 200 },
  { path: "/about", status: "warnings", http: 200 },
  { path: "/archive/2025", status: "warnings", http: 200 },
  { path: "/archive/2024-index", status: "error", http: 404 },
  { path: "/docs/print-spec", status: "warnings", http: 200 },
  { path: "/docs/binding", status: "passed", http: 200 },
  { path: "/docs/typography", status: "passed", http: 200 },
  { path: "/docs/glossary", status: "passed", http: 200 },
  { path: "/contact", status: "passed", http: 200 },
  { path: "/legal/privacy", status: "passed", http: 200 },
  { path: "/legal/terms", status: "passed", http: 200 },
  { path: "/editions/spring", status: "passed", http: 200 },
  { path: "/editions/autumn", status: "passed", http: 200 },
  { path: "/editions/monographs", status: "passed", http: 200 },
  { path: "/press", status: "passed", http: 200 },
  { path: "/rss.xml", status: "not_measured", http: null },
  { path: "/admin/preview", status: "not_measured", http: 403 },
  { path: "/changelog", status: "passed", http: 200 },
  { path: "/faq", status: "passed", http: 200 },
  { path: "/search", status: "queued", http: null },
];

export const SAMPLE_SITEMAP_URLS: string[] = [
  `${SAMPLE_ORIGIN}/`,
  `${SAMPLE_ORIGIN}/catalog`,
  `${SAMPLE_ORIGIN}/catalog/field-manuals`,
  `${SAMPLE_ORIGIN}/pricing`,
  `${SAMPLE_ORIGIN}/about`,
  `${SAMPLE_ORIGIN}/docs/print-spec`,
  `${SAMPLE_ORIGIN}/editions/spring`,
  `${SAMPLE_ORIGIN}/press`,
  `${SAMPLE_ORIGIN}/rss.xml`,
];

export const SAMPLE_LINKS: PersistedLinkRow[] = [
  ["/", "/catalog", "Browse Catalog", "ok", 200],
  ["/", "/pricing", "Pricing", "ok", 200],
  ["/", "/about", "About Northwind", "ok", 200],
  ["/", "/docs/print-spec", "Print Specifications", "ok", 200],
  ["/", "/editions/spring", "Spring Edition", "ok", 200],
  ["/", "/archive/2025", "2025 Archive", "ok", 200],
  ["/catalog", "/", "Home", "ok", 200],
  ["/catalog", "/catalog/field-manuals", "Field Manuals", "ok", 200],
  ["/catalog", "/checkout", "Checkout", "ok", 200],
  ["/catalog", "/editions/autumn", "Autumn Edition", "ok", 200],
  ["/catalog", "/editions/monographs", "Monographs", "ok", 200],
  ["/catalog/field-manuals", "/catalog", "Back to Catalog", "ok", 200],
  ["/catalog/field-manuals", "/checkout", "Order Manual", "ok", 200],
  ["/pricing", "/checkout", "Subscribe", "ok", 200],
  ["/pricing", "/faq", "Billing FAQ", "ok", 200],
  ["/about", "/legal/privacy", "Privacy Policy", "ok", 200],
  ["/about", "/legal/terms", "Terms", "ok", 200],
  ["/about", "/contact", "Contact", "ok", 200],
  ["/about", "/changelog", "Changelog", "ok", 200],
  ["/docs/print-spec", "/docs/binding", "Binding Standards", "ok", 200],
  ["/docs/binding", "/docs/typography", "Typography Guide", "ok", 200],
  ["/docs/typography", "/docs/glossary", "Print Glossary", "ok", 200],
  ["/archive/2025", "/archive/2024-index", "2024 Index", "broken", 404],
].map(([fromPath, toPath, anchorText, status, httpStatus], index) => ({
  id: `sample-link-${index + 1}`,
  audit_id: "sample-004",
  page_id: null,
  user_id: null,
  source_url: `${SAMPLE_ORIGIN}${fromPath}`,
  target_url: `${SAMPLE_ORIGIN}${toPath}`,
  anchor_text: String(anchorText),
  is_external: false,
  rel: [],
  nofollow: false,
  http_status: typeof httpStatus === "number" ? httpStatus : null,
  status: status as PersistedLinkRow["status"],
}));

export const SAMPLE_PAGES: CrawledPageSummary[] = SAMPLE_PATHS.map((entry) => {
  const url = `${SAMPLE_ORIGIN}${entry.path}`;
  const matching = SAMPLE_FINDINGS.filter((f) => f.pageUrl === url);
  return {
    url,
    path: entry.path,
    httpStatus: entry.http,
    status: entry.status,
    findingCount: matching.length,
    criticalCount: matching.filter((f) => f.severity === "critical").length,
    measuredAt: entry.http ? "2026-12-04T06:00:00.000Z" : null,
  };
});

export function buildSamplePageField(count: number): CrawledPageSummary[] {
  const safeCount = Math.max(1, Math.min(500, count));
  const statuses: PageCrawlStatus[] = [
    "passed",
    "passed",
    "passed",
    "warnings",
    "passed",
    "critical",
    "passed",
    "not_measured",
    "warnings",
    "passed",
  ];
  return Array.from({ length: safeCount }, (_, index) => {
    if (index < SAMPLE_PAGES.length) {
      return SAMPLE_PAGES[index];
    }
    const status = statuses[index % statuses.length];
    const path = `/catalog/item-${String(index + 1).padStart(3, "0")}`;
    return {
      url: `${SAMPLE_ORIGIN}${path}`,
      path,
      httpStatus: status === "not_measured" ? 403 : 200,
      status,
      findingCount: status === "critical" ? 2 : status === "warnings" ? 1 : 0,
      criticalCount: status === "critical" ? 1 : 0,
      measuredAt: status === "not_measured" ? null : "2026-12-04T06:00:00.000Z",
    };
  });
}

export const SAMPLE_INSPECTION_RUN: InspectionRunSummary = {
  id: "sample-004",
  targetUrl: SAMPLE_ORIGIN,
  status: "completed",
  overallStatus: "measured",
  overallScore: 78,
  isSample: true,
  categories: [
    {
      category: "seo",
      label: "SEO & Indexability",
      weight: 25,
      status: "measured",
      score: 84,
      findingCounts: { critical: 1, high: 0, medium: 1, low: 0 },
    },
    {
      category: "performance",
      label: "Performance & Vitals",
      weight: 25,
      status: "measured",
      score: 72,
      findingCounts: { critical: 0, high: 1, medium: 0, low: 0 },
    },
    {
      category: "accessibility",
      label: "Accessibility (WCAG 2.2 AA)",
      weight: 20,
      status: "measured",
      score: 68,
      findingCounts: { critical: 1, high: 0, medium: 1, low: 0 },
    },
    {
      category: "links",
      label: "Link Integrity",
      weight: 10,
      status: "measured",
      score: 82,
      findingCounts: { critical: 0, high: 1, medium: 0, low: 1 },
    },
    {
      category: "images",
      label: "Media & Alt Coverage",
      weight: 10,
      status: "measured",
      score: 76,
      findingCounts: { critical: 0, high: 0, medium: 1, low: 0 },
    },
    {
      category: "content",
      label: "Content & Structure",
      weight: 10,
      status: "not_measured",
      score: null,
      notMeasuredReason:
        "Readability & duplicate-copy analyzer deferred to Phase 2; never reported as passed.",
      findingCounts: { critical: 0, high: 0, medium: 0, low: 0 },
    },
  ],
  pages: SAMPLE_PAGES,
  findings: SAMPLE_FINDINGS,
  startedAt: "2026-12-04T05:59:12.000Z",
  completedAt: "2026-12-04T06:00:08.000Z",
};

export const SAMPLE_PROJECTS = [
  {
    id: "proj-northwind",
    origin: "https://northwind-press.example",
    lastRunId: "sample-004",
    lastScore: 78,
    pagesCrawled: 24,
    criticalCount: 2,
    lastInspectedAt: "2026-12-04 06:00 UTC",
  },
  {
    id: "proj-meridian",
    origin: "https://meridian-clinic.example",
    lastRunId: "sample-003",
    lastScore: 91,
    pagesCrawled: 18,
    criticalCount: 0,
    lastInspectedAt: "2026-12-02 14:22 UTC",
  },
  {
    id: "proj-harbor",
    origin: "https://harbor-craft.example",
    lastRunId: "sample-002",
    lastScore: null,
    pagesCrawled: 6,
    criticalCount: 1,
    lastInspectedAt: "2026-11-29 09:40 UTC",
  },
] as const;

export const SAMPLE_COMPARE_BASELINES = [
  {
    category: "SEO & Indexability",
    weight: 25,
    baseline: 76,
    current: 84,
    status: "measured" as const,
  },
  {
    category: "Performance & Vitals",
    weight: 25,
    baseline: 64,
    current: 72,
    status: "measured" as const,
  },
  {
    category: "Accessibility (WCAG 2.2 AA)",
    weight: 20,
    baseline: 74,
    current: 68,
    status: "measured" as const,
  },
  {
    category: "Link Integrity",
    weight: 10,
    baseline: 82,
    current: 82,
    status: "measured" as const,
  },
  {
    category: "Media & Alt Coverage",
    weight: 10,
    baseline: 70,
    current: 76,
    status: "measured" as const,
  },
  {
    category: "Content & Structure",
    weight: 10,
    baseline: null,
    current: null,
    status: "not_measured" as const,
  },
] as const;

export const SAMPLE_ROBOTS_TXT = `# Sample Northwind Press robots.txt
User-agent: OAI-SearchBot
Allow: /
Disallow: /checkout

User-agent: Claude-SearchBot
Allow: /

User-agent: GPTBot
Disallow: /

User-agent: ClaudeBot
Disallow: /

User-agent: CCBot
Disallow: /

User-agent: Google-Extended
Disallow: /

User-agent: Perplexity-User
Disallow: /

User-agent: *
Allow: /
Disallow: /checkout
Disallow: /admin/

Sitemap: https://northwind-press.example/sitemap.xml`;

export const SAMPLE_LLMS_PROBE = {
  checkedAt: "2026-12-05T09:00:00.000Z",
  llmsTxt: {
    present: true,
    statusCode: 200,
    title: "Northwind Press",
    summaryQuote:
      "Archival printing guides, binding tolerances, and paper specifications.",
    linkCount: 4,
    validMarkdownStructure: true,
    preview:
      "# Northwind Press\n> Archival printing guides, binding tolerances, and paper specifications.\n\n## Documentation\n- [Print Spec](/docs/print-spec): Official offset tolerance sheets.\n- [Binding Guide](/docs/binding): Thread-sewn monograph tolerances.",
  },
  llmsFullTxt: {
    present: false,
    statusCode: 404,
    byteLength: null,
  },
} as const;
