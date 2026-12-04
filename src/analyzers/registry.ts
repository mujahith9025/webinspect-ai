import type {
  AnalyzerFindingDraft,
  RuleCategory,
  RuleMetadata,
} from "@/analyzers/types";

export const RULE_REGISTRY_VERSION = "1.0.0" as const;

export const AUTOMATED_A11Y_MANUAL_CHECKLIST: readonly string[] = [
  "Manual keyboard walkthrough: verify complex widgets (menus, modals, carousels) have no focus traps.",
  "Screen reader review: confirm dynamic live announcements, chart summaries, and icon context read naturally.",
  "Visual reading order & zoom: test 200% browser zoom and high-contrast modes across responsive breakpoints.",
  "Meaningful alt accuracy: confirm descriptive alt text conveys actual image intent beyond syntax presence.",
] as const;

export const RULE_REGISTRY: readonly RuleMetadata[] = [
  // ===========================================================================
  // 1. TECHNICAL SEO (SEO-001 .. SEO-012)
  // ===========================================================================
  {
    ruleId: "SEO-001",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Canonical link missing, conflicting, or non-routable",
    description:
      "Checks that every indexable page declares a single valid canonical URL pointing to the public origin rather than missing, duplicate, localhost, or HTTP 4xx/5xx targets.",
    whyItMatters:
      "Broken or conflicting canonical tags split link equity or cause search engines to drop production URLs in favor of local/staging hosts.",
    howToFix:
      'Emit one absolute <link rel="canonical"> matching the verified public HTTPS URL on each indexable route.',
    manualReviewNotes: [
      "Confirm intentionally canonicalized parameter variants point to the desired primary page.",
    ],
    fixtures: {
      passingHtmlOrHeader:
        '<link rel="canonical" href="https://example.com/pricing" />',
      failingHtmlOrHeader:
        '<link rel="canonical" href="http://localhost:3000/pricing" />',
      targetNote: "Indexable HTML page head",
    },
  },
  {
    ruleId: "SEO-002",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing or duplicate <title> tag",
    description:
      "Ensures every crawled HTML page defines a non-empty <title> that is unique across the audited site.",
    whyItMatters:
      "Missing or repeated document titles hide what makes each route distinct in search results and browser tabs.",
    howToFix:
      "Generate a unique, route-specific <title> per page using server metadata.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "<title>Pricing Plans — WebInspect AI</title>",
      failingHtmlOrHeader: '<head><meta charset="utf-8"></head>',
      targetNote: "<head> document title",
    },
  },
  {
    ruleId: "SEO-003",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "info",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Title length outside recommended snippet range (advisory)",
    description:
      "Reports titles shorter than 20 characters or longer than 60 characters as search-snippet truncation advice, never as a hard failure.",
    whyItMatters:
      "Search engines often truncate titles beyond ~60 characters or treat 1–2 word titles as low context.",
    howToFix:
      "Tighten key topic words within roughly 25–60 characters for clarity in search snippets.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        "<title>Technical Website Audit Tool — WebInspect AI</title>",
      failingHtmlOrHeader: "<title>Home</title>",
      targetNote: "<title> text length",
    },
  },
  {
    ruleId: "SEO-004",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing or duplicate meta description",
    description:
      'Detects pages without <meta name="description"> or sharing an identical description with another crawled route.',
    whyItMatters:
      "Unique descriptions help visitors distinguish similar pages in search snippets.",
    howToFix:
      'Write a specific, concise <meta name="description" content="..."> summary per route.',
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<meta name="description" content="Compare team plans, crawl quotas, and export options for WebInspect AI." />',
      failingHtmlOrHeader: '<meta name="description" content="" />',
      targetNote: '<meta name="description"> attribute',
    },
  },
  {
    ruleId: "SEO-005",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "info",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Meta description length advisory",
    description:
      "Advises when meta descriptions fall under 70 characters or exceed 160 characters; treated strictly as guidance rather than failure.",
    whyItMatters:
      "Descriptions outside 70–160 characters may get cropped mid-sentence or replaced by auto-generated snippets.",
    howToFix:
      "Aim for 90–155 characters summarizing the primary user value on the page.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<meta name="description" content="Inspect every crawled page with deterministic SEO, broken-link, image, content, and WCAG 2.2 AA accessibility rules." />',
      failingHtmlOrHeader: '<meta name="description" content="Read more here." />',
      targetNote: '<meta name="description"> length',
    },
  },
  {
    ruleId: "SEO-006",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing/multiple <h1> or skipped heading hierarchy",
    description:
      "Checks that each page has exactly one primary <h1> and does not skip heading levels (such as jumping from <h1> directly to <h3>).",
    whyItMatters:
      "Clean heading outlines anchor both search topical hierarchy and assistive screen-reader navigation.",
    howToFix:
      "Keep one <h1> describing the main route heading and increment h2 -> h3 -> h4 sequentially.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "<h1>Audit Overview</h1><h2>Category Scores</h2>",
      failingHtmlOrHeader: "<h1>Audit Overview</h1><h3>Skipped Section</h3>",
      targetNote: "h1–h6 document heading tags",
    },
  },
  {
    ruleId: "SEO-007",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Accidental noindex directive in meta robots or HTTP header",
    description:
      'Flags pages carrying noindex in <meta name="robots">, <meta name="googlebot">, or the HTTP X-Robots-Tag response header.',
    whyItMatters:
      "A stray staging noindex directive removes production pages completely from search indexing.",
    howToFix:
      "Remove noindex unless the route is intentionally excluded from search engines.",
    manualReviewNotes: [
      "Verify whether noindex was intentional for thank-you, auth, or internal search routes.",
    ],
    fixtures: {
      passingHtmlOrHeader: '<meta name="robots" content="index, follow" />',
      failingHtmlOrHeader: '<meta name="robots" content="noindex, nofollow" />',
      targetNote: "meta[name='robots'] & X-Robots-Tag header",
    },
  },
  {
    ruleId: "SEO-008",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "robots.txt missing, server-erroring, or blocking crawl root",
    description:
      "Evaluates /robots.txt reachability and ensures important site routes or the homepage are not accidentally disallowed.",
    whyItMatters:
      "Server errors (5xx) on robots.txt or overly broad Disallow: / rules can stall crawler discovery across the whole origin.",
    howToFix:
      "Serve a clean HTTP 200 /robots.txt allowing public sections and declaring the XML sitemap URL.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        "User-agent: *\nAllow: /\nSitemap: https://example.com/sitemap.xml",
      failingHtmlOrHeader: "User-agent: *\nDisallow: /",
      targetNote: "/robots.txt policy",
    },
  },
  {
    ruleId: "SEO-009",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Sitemap missing, malformed, or listing redirecting/failing URLs",
    description:
      "Audits sitemap discovery and probes listed sitemap URLs to flag missing sitemaps, XML errors, redirects, or 4xx/5xx endpoints.",
    whyItMatters:
      "Submitting broken or redirecting URLs in sitemap.xml degrades crawl trust and wastes crawler budget.",
    howToFix:
      "Include only canonical HTTP 200 routes in sitemap.xml and resolve any 3xx/4xx/5xx sitemap entries.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "<url><loc>https://example.com/guide</loc></url>",
      failingHtmlOrHeader: "<url><loc>https://example.com/old-redirect</loc></url>",
      targetNote: "sitemap.xml entries",
    },
  },
  {
    ruleId: "SEO-010",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Invalid JSON-LD structured data",
    description:
      'Parses every <script type="application/ld+json"> block to detect syntax failures or missing @context/@type schema fields.',
    whyItMatters:
      "Broken JSON-LD causes rich search snippets (articles, FAQs, breadcrumbs, products) to be silently ignored.",
    howToFix:
      "Serialize JSON-LD objects programmatically with valid JSON and Schema.org @context/@type properties.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Guide"}</script>',
      failingHtmlOrHeader:
        '<script type="application/ld+json">{bad json: true</script>',
      targetNote: "script[type='application/ld+json']",
    },
  },
  {
    ruleId: "SEO-011",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "critical",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Non-HTTPS target or mixed-content subresources",
    description:
      "Flags insecure http:// page origins (outside local loopback tests) and any http:// images, scripts, or stylesheets embedded inside an https:// document.",
    whyItMatters:
      "Mixed content breaks padlock trust and modern browsers automatically block insecure active scripts/stylesheets.",
    howToFix:
      "Serve both the origin and all referenced scripts, styles, and media assets over HTTPS.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<img src="https://cdn.example.com/hero.webp" alt="Hero">',
      failingHtmlOrHeader: '<script src="http://cdn.example.com/widget.js"></script>',
      targetNote: "HTTP URLs inside HTTPS document",
    },
  },
  {
    ruleId: "SEO-012",
    version: RULE_REGISTRY_VERSION,
    category: "seo",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing HTML lang attribute or social preview metadata",
    description:
      'Checks for a valid <html lang="..."> tag and social preview tags (og:title, og:description, og:image, twitter:card).',
    whyItMatters:
      "Missing lang degrades screen readers and translation, while incomplete OpenGraph/Twitter tags yield blank link shares.",
    howToFix:
      'Set <html lang="en"> (or the page language) and define og:title, og:description, og:image, and twitter:card.',
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<html lang="en"><head><meta property="og:title" content="Guide"><meta property="og:description" content="Summary"><meta property="og:image" content="https://example.com/og.png"><meta name="twitter:card" content="summary_large_image"></head>',
      failingHtmlOrHeader: "<html><head><title>No Lang or OG</title></head>",
      targetNote: "<html lang> and OpenGraph/Twitter meta tags",
    },
  },

  // ===========================================================================
  // 2. BROKEN LINKS (LNK-007 .. LNK-011)
  // ===========================================================================
  {
    ruleId: "LNK-007",
    version: RULE_REGISTRY_VERSION,
    category: "links",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Broken internal or external link (HTTP 4xx/5xx)",
    description:
      "Probes internal and external links using HEAD then GET fallback through the SSRF-guarded fetcher, listing every source page linking to a 4xx/5xx destination.",
    whyItMatters:
      "Broken links interrupt user workflows, waste crawler budget, and signal neglected maintenance.",
    howToFix:
      "Update each href across all listed source pages or add a clean permanent redirect.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<a href="/guide">Documentation Guide</a>',
      failingHtmlOrHeader: '<a href="/missing-404-page">Old Link</a>',
      targetNote: "Anchor href returning 404/500",
    },
  },
  {
    ruleId: "LNK-008",
    version: RULE_REGISTRY_VERSION,
    category: "links",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Link target timed out, failed DNS lookup, or hit SSRF policy",
    description:
      "Reports outbound or internal href targets that failed DNS resolution, timed out on HEAD/GET, or pointed to private/blocked hosts, along with every source page.",
    whyItMatters:
      "Dead external hosts and unreachable domains strand users without clear fallback navigation.",
    howToFix:
      "Remove dead external links, replace localhost staging hrefs, or verify target DNS availability.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<a href="https://example.com/docs">Docs</a>',
      failingHtmlOrHeader: '<a href="https://nonexistent.invalid/docs">Dead Docs</a>',
      targetNote: "Unreachable or timed-out link target",
    },
  },
  {
    ruleId: "LNK-009",
    version: RULE_REGISTRY_VERSION,
    category: "links",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Link triggers redirect chain or redirect loop",
    description:
      "Identifies href targets passing through 2 or more redirects or entering a redirect loop, showing every source page containing the link.",
    whyItMatters:
      "Multi-hop redirect chains add latency on every click, and redirect loops make destinations unreachable.",
    howToFix:
      "Link directly to the final destination URL or break cyclic redirect rules.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<a href="/final-destination">Pricing</a>',
      failingHtmlOrHeader: '<a href="/hop-1">Legacy Pricing</a>',
      targetNote: "Multi-hop redirect chain or loop",
    },
  },
  {
    ruleId: "LNK-010",
    version: RULE_REGISTRY_VERSION,
    category: "links",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing fragment #anchor target on destination page",
    description:
      "Verifies same-page and crawled-page #fragment anchors resolve to a matching id or a[name] target element.",
    whyItMatters:
      "Dead fragment links silently scroll users to the top instead of jumping directly to the intended section.",
    howToFix:
      'Add a matching id="..." attribute on the target section or update the link fragment.',
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<a href="#faq">FAQ</a><section id="faq">...</section>',
      failingHtmlOrHeader: '<a href="#missing-anchor">Jump to section</a>',
      targetNote: "href='#fragment' with missing target id",
    },
  },
  {
    ruleId: "LNK-011",
    version: RULE_REGISTRY_VERSION,
    category: "links",
    defaultSeverity: "low",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Bot-blocked external link marked unverified (not broken)",
    description:
      "Flags external destinations returning WAF/bot-protection challenges (HTTP 403/429/challenge headers) honestly as 'unverified' rather than falsely reporting broken links.",
    whyItMatters:
      "Many commercial websites block automated crawlers while loading normally for real browsers; distinguishing bot blocks prevents false 404 noise.",
    howToFix:
      "Spot-check listed unverified URLs in a regular browser to confirm the page still exists.",
    manualReviewNotes: [
      "Open the unverified URL directly in your browser to confirm human visitors are unaffected.",
    ],
    fixtures: {
      passingHtmlOrHeader: "HTTP 200 OK",
      failingHtmlOrHeader: "HTTP 403 Forbidden (cf-mitigated: challenge)",
      targetNote: "Bot-protected external href",
    },
  },

  // ===========================================================================
  // 3. IMAGES (IMG-003 .. IMG-010)
  // ===========================================================================
  {
    ruleId: "IMG-003",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Non-decorative image missing alt attribute",
    description:
      'Requires alt text on meaningful <img> elements while explicitly permitting intentionally decorative images marked alt="" (with optional role="presentation" or aria-hidden="true").',
    whyItMatters:
      "Images lacking an alt attribute cause screen readers to announce raw filenames or skip critical product/UI information.",
    howToFix:
      'Write concise alt text describing the image purpose, or set alt="" on purely decorative visuals.',
    manualReviewNotes: [
      'Confirm images with alt="" are truly decorative and do not convey essential meaning.',
    ],
    fixtures: {
      passingHtmlOrHeader:
        '<img src="/chart.webp" alt="Quarterly traffic rose 18%" width="600" height="320" /><img src="/divider.svg" alt="" role="presentation" width="24" height="24" />',
      failingHtmlOrHeader: '<img src="/product.jpg" width="600" height="400" />',
      targetNote: "<img> without alt attribute",
    },
  },
  {
    ruleId: "IMG-004",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Filename-style or placeholder alt text",
    description:
      "Detects unhelpful alt values matching raw filenames or generic placeholders (e.g., IMG_1234.jpg, screenshot-2026.png, image1, photo.webp).",
    whyItMatters:
      "Hearing 'IMG underscore 4021 dot jpg' gives assistive-tech users zero understanding of the visual.",
    howToFix:
      "Replace automated filename defaults with plain, descriptive text matching the visual context.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<img src="/team.webp" alt="Three engineers reviewing audit findings at a whiteboard" width="800" height="500" />',
      failingHtmlOrHeader:
        '<img src="/uploads/IMG_0421.jpg" alt="IMG_0421.jpg" width="800" height="500" />',
      targetNote: "img[alt] matching filename pattern",
    },
  },
  {
    ruleId: "IMG-005",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Oversized image file (> 200 KB)",
    description:
      "Checks image response Content-Length / transferred byte weight and warns when an image exceeds 200 KB.",
    whyItMatters:
      "Multi-megabyte unoptimized photos consume mobile bandwidth and delay hero rendering.",
    howToFix:
      "Compress and resize the asset or convert to WebP/AVIF to keep payload under 200 KB.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "68 KB optimized WebP",
      failingHtmlOrHeader: "1.4 MB uncompressed PNG",
      targetNote: "Image payload size",
    },
  },
  {
    ruleId: "IMG-006",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "medium",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Intrinsic image dimensions much larger than rendered box",
    description:
      "Compares naturalWidth × naturalHeight (or HTML width/height) against rendered CSS dimensions and flags assets scaled down more than 2x on both axes.",
    whyItMatters:
      "Downloading a 2400px photo into a 160px thumbnail wastes >95% of decoded pixels and GPU texture memory.",
    howToFix:
      "Serve appropriately sized responsive srcset candidates matching displayed CSS width.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "Natural 400x300 rendered inside 320x240 container (1.25x)",
      failingHtmlOrHeader: "Natural 2400x1600 rendered inside 160x106 thumbnail (15x)",
      targetNote: "Natural pixels vs layout display box",
    },
  },
  {
    ruleId: "IMG-007",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Image missing explicit width and height attributes",
    description:
      "Flags <img> elements omitting intrinsic width and height HTML attributes.",
    whyItMatters:
      "Without width and height attributes, browsers cannot reserve aspect-ratio space before image load, triggering Cumulative Layout Shift (CLS).",
    howToFix:
      "Specify explicit width and height integer attributes matching the asset aspect ratio.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<img src="/cover.webp" alt="Cover" width="800" height="450" />',
      failingHtmlOrHeader: '<img src="/cover.webp" alt="Cover" />',
      targetNote: "img missing width/height attributes",
    },
  },
  {
    ruleId: "IMG-008",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "low",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Legacy image format (prefer WebP or AVIF)",
    description:
      "Advises upgrading large raster JPG/PNG/GIF/BMP assets to modern WebP or AVIF formats.",
    whyItMatters:
      "AVIF and WebP deliver equivalent photographic sharpness at roughly 25–50% smaller transfer sizes.",
    howToFix:
      "Transcode large raster assets to .avif or .webp and serve via <picture> or image CDN.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<img src="/hero.avif" alt="Hero" width="1200" height="630" />',
      failingHtmlOrHeader:
        '<img src="/hero.bmp" alt="Hero" width="1200" height="630" />',
      targetNote: "Raster format check (.jpg/.png/.bmp/.gif)",
    },
  },
  {
    ruleId: "IMG-009",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Lazy-loading misconfiguration (above-fold lazy or invalid loading value)",
    description:
      'Flags primary hero or above-the-fold images marked loading="lazy" (which delays initial visibility) as well as invalid loading attribute values.',
    whyItMatters:
      'Applying loading="lazy" to the hero image forces the browser to wait for layout intersection before fetching the main visual.',
    howToFix:
      'Use loading="eager" (or omit loading) on hero/above-the-fold visuals, reserving loading="lazy" for off-screen images.',
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<header><img src="/hero.webp" alt="Hero" width="1200" height="600" fetchpriority="high" /></header>',
      failingHtmlOrHeader:
        '<section class="hero"><img src="/hero.webp" alt="Hero" loading="lazy" width="1200" height="600" /></section>',
      targetNote: "Above-the-fold or hero img[loading='lazy']",
    },
  },
  {
    ruleId: "IMG-010",
    version: RULE_REGISTRY_VERSION,
    category: "images",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Broken image asset (HTTP 4xx/5xx or failed load)",
    description:
      "Probes discovered image src URLs through the SSRF-guarded fetcher (plus rendered naturalWidth === 0 when browser-rendered) to detect broken assets.",
    whyItMatters:
      "Broken image icons degrade credibility and hide key product visuals from visitors.",
    howToFix: "Restore the missing asset file or fix the broken src path.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<img src="/assets/logo.webp" alt="Logo" width="120" height="32" />',
      failingHtmlOrHeader:
        '<img src="/assets/missing-404.png" alt="Logo" width="120" height="32" />',
      targetNote: "Broken <img> HTTP status or zero naturalWidth",
    },
  },

  // ===========================================================================
  // 4. CONTENT (CNT-001 .. CNT-006)
  // ===========================================================================
  {
    ruleId: "CNT-001",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "medium",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Thin page copy (< 150 visible words)",
    description:
      "Measures extracted visible word count and flags indexable routes containing fewer than 150 words of meaningful copy.",
    whyItMatters:
      "Thin pages rarely answer visitor intent or differentiate themselves in organic search.",
    howToFix:
      "Expand substantive documentation, product specifications, or consolidate empty stub routes.",
    manualReviewNotes: [
      "Utility views such as login or minimal contact cards may legitimately contain fewer words.",
    ],
    fixtures: {
      passingHtmlOrHeader:
        "Detailed guide exceeding 150 words explaining setup steps, architecture limits, and troubleshooting checklists.",
      failingHtmlOrHeader: "<p>Welcome. More details will arrive soon.</p>",
      targetNote: "Visible page word count < 150",
    },
  },
  {
    ruleId: "CNT-002",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "high",
    effort: "substantial",
    isScored: true,
    automated: true,
    title: "Exact or near-duplicate page content across routes",
    description:
      "Compares normalized page text across crawled routes using exact content hashing and 3-gram Jaccard similarity (>= 0.80).",
    whyItMatters:
      "Near-identical copy across multiple URLs causes keyword cannibalization and bloats site maintenance.",
    howToFix:
      "Consolidate redundant routes with canonical tags or differentiate copy for each target audience.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "Unique per-route prose covering distinct features",
      failingHtmlOrHeader: "Two separate routes sharing >80% identical body paragraphs",
      targetNote: "Cross-page text similarity >= 80%",
    },
  },
  {
    ruleId: "CNT-003",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "low",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Flat or unclear section heading outline",
    description:
      "Flags long content pages (> 300 words) that have zero <h2>/<h3> section subheadings to structure long prose.",
    whyItMatters:
      "Clear section headings help readers skim quickly and let screen-reader users jump directly by topic.",
    howToFix:
      "Break multi-hundred-word sections into clear descriptive <h2> and <h3> subheadings.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        "<h1>Guide</h1><h2>Setup</h2><p>...</p><h2>Verification</h2><p>...</p>",
      failingHtmlOrHeader:
        "<h1>Guide</h1><p>...400 continuous words without any subheadings...</p>",
      targetNote: "Long prose lacking h2/h3 outline sections",
    },
  },
  {
    ruleId: "CNT-004",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "low",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Very long paragraph (> 150 words)",
    description:
      "Identifies individual <p> blocks exceeding 150 words that create dense walls of text.",
    whyItMatters:
      "Overlong paragraphs strain reading comprehension on both mobile screens and desktop viewports.",
    howToFix:
      "Split dense paragraphs into 2–4 concise sentences or structured bullet lists.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        "<p>Keep each paragraph focused on one clear idea under ~80 words.</p>",
      failingHtmlOrHeader: "<p>A 180-word single unbroken paragraph...</p>",
      targetNote: "Individual <p> word length",
    },
  },
  {
    ruleId: "CNT-005",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "info",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Complex readability score (English only — Flesch Reading Ease)",
    description:
      'Computes Flesch Reading Ease strictly for English pages (<html lang="en*">), explicitly labelled English-only, advising when dense jargon drops readability below 45.',
    whyItMatters:
      "Plain-language explanations reduce cognitive load and improve conversion clarity; non-English pages are skipped cleanly instead of applying invalid English syllable heuristics.",
    howToFix:
      "Shorten nested clauses and prefer familiar concrete verbs for English-language readers.",
    manualReviewNotes: [
      "Technical documentation or legal policies may intentionally use domain terminology.",
    ],
    fixtures: {
      passingHtmlOrHeader:
        '<html lang="en"><body><p>Run the check on your page. Fix the missing labels first. Re-run the test to prove it passed.</p></body></html>',
      failingHtmlOrHeader:
        '<html lang="en"><body><p>Notwithstanding multidirectional algorithmic permutations, non-deterministic orchestrations substantially exacerbate comprehension latency...</p></body></html>',
      targetNote: "English-only Flesch Reading Ease",
    },
  },
  {
    ruleId: "CNT-006",
    version: RULE_REGISTRY_VERSION,
    category: "content",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Placeholder or unfinished template copy",
    description:
      "Scans visible page prose for unreplaced placeholder markers (Lorem ipsum, TBD, Coming soon, Under construction, Insert text here, empty sections).",
    whyItMatters:
      "Shipping template lorem-ipsum or unfinished placeholders erodes user trust immediately.",
    howToFix:
      "Replace placeholder blocks with real verified copy or unpublish incomplete routes.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "<p>Published documentation for v1.0 release.</p>",
      failingHtmlOrHeader:
        "<p>Lorem ipsum dolor sit amet, consectetur adipiscing elit. TBD.</p>",
      targetNote: "Placeholder strings in visible text",
    },
  },

  // ===========================================================================
  // 5. ACCESSIBILITY (A11Y-004 .. A11Y-012) — Automated + Manual Review List
  // ===========================================================================
  {
    ruleId: "A11Y-004",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Button or link has no accessible name",
    description:
      "Automated check detecting icon-only <button> or <a> controls lacking visible text, aria-label, or aria-labelledby.",
    whyItMatters:
      "Screen readers and speech-control tools announce unlabeled buttons as empty 'button' controls, blocking navigation and forms.",
    howToFix:
      "Add visible button copy, visually hidden text, or a descriptive aria-label.",
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<button type="button" aria-label="Close drawer"><svg aria-hidden="true"/></button>',
      failingHtmlOrHeader:
        '<button class="icon-submit" type="submit"><svg width="16" height="16"/></button>',
      targetNote: "button / a without accessible name",
    },
  },
  {
    ruleId: "A11Y-005",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Insufficient foreground/background color contrast (WCAG 2.2 AA)",
    description:
      "Automated axe-core and computed-style check flagging text contrast below 4.5:1 (or 3:1 for large text >= 18pt / 14pt bold).",
    whyItMatters:
      "Low-contrast text fades into light backgrounds for low-vision users, older displays, and outdoor sunlight.",
    howToFix:
      "Darken text tokens or lighten background surfaces until contrast reaches >= 4.5:1.",
    manualReviewNotes: [
      "Text rendered over background photography/gradients must be checked visually using take_screenshot.",
      ...AUTOMATED_A11Y_MANUAL_CHECKLIST,
    ],
    fixtures: {
      passingHtmlOrHeader: "color: #161615 on #FAF9F6 (~16.9:1)",
      failingHtmlOrHeader: "color: #C5C2BA on #FAF9F6 (~1.6:1)",
      targetNote: "Computed text color contrast ratio",
    },
  },
  {
    ruleId: "A11Y-006",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Orphaned form control missing programmatic label",
    description:
      'Automated check ensuring <input>, <select>, and <textarea> controls bind cleanly to a <label for="...">, wrapping <label>, aria-label, or aria-labelledby.',
    whyItMatters:
      "Relying only on placeholder text removes labels once typing starts and breaks assistive-technology form announcements.",
    howToFix:
      'Associate an explicit <label for="id"> element with every interactive form control.',
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<label for="email-in">Email</label><input id="email-in" type="email" />',
      failingHtmlOrHeader: '<input type="email" placeholder="Enter email" />',
      targetNote: "Unlabeled form input/select/textarea",
    },
  },
  {
    ruleId: "A11Y-007",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing or ambiguous landmark regions (<main>, <nav>)",
    description:
      "Automated landmark audit checking that each page exposes one <main> landmark and labels multiple <nav> landmarks cleanly.",
    whyItMatters:
      "Keyboard and screen-reader users rely on <main> and <nav> landmarks to skip repetitive headers in one keystroke.",
    howToFix:
      "Wrap core route content inside one <main> element and add distinct aria-label attributes when multiple <nav> blocks exist.",
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<nav aria-label="Primary">...</nav><main><h1>Page</h1></main>',
      failingHtmlOrHeader: '<div class="content"><h1>No Main Landmark</h1></div>',
      targetNote: "Document <main> / <nav> landmarks",
    },
  },
  {
    ruleId: "A11Y-008",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Duplicate DOM id values",
    description:
      "Automated check detecting duplicate id attributes within the same DOM tree.",
    whyItMatters:
      "Duplicate IDs break aria-labelledby, <label for>, skip links, and anchor targets unpredictably.",
    howToFix:
      "Keep every id attribute unique per document using scoped prefixes or React useId().",
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<section id="section-a"></section><section id="section-b"></section>',
      failingHtmlOrHeader: '<div id="dup-id">A</div><div id="dup-id">B</div>',
      targetNote: "Duplicate id attributes in DOM",
    },
  },
  {
    ruleId: "A11Y-009",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "high",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Suppressed keyboard focus indicator",
    description:
      "Automated inspection scanning inline/computed styles and CSS rules for outline: none or outline: 0 on interactive controls without visible focus ring fallback.",
    whyItMatters:
      "Sighted keyboard and switch-device users lose track of where they are when focus outlines are stripped.",
    howToFix:
      "Never suppress :focus-visible outlines unless replaced with a clear 2px high-contrast ring.",
    manualReviewNotes: [
      "Tab through every interactive element on desktop viewport to verify focus indicators remain visible over all surfaces.",
      ...AUTOMATED_A11Y_MANUAL_CHECKLIST,
    ],
    fixtures: {
      passingHtmlOrHeader: "button:focus-visible { outline: 2px solid #D9532F; }",
      failingHtmlOrHeader: '<button style="outline: none">Submit</button>',
      targetNote: "Interactive focus style suppression",
    },
  },
  {
    ruleId: "A11Y-010",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "critical",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Mobile viewport missing or zoom-blocking enabled",
    description:
      'Automated check verifying <meta name="viewport"> exists and does not disable pinch zoom via user-scalable=no or maximum-scale < 2.',
    whyItMatters:
      "Blocking pinch zoom traps low-vision mobile users from enlarging small text or UI details (WCAG 1.4.4).",
    howToFix:
      'Set <meta name="viewport" content="width=device-width, initial-scale=1"> without user-scalable=no.',
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<meta name="viewport" content="width=device-width, initial-scale=1" />',
      failingHtmlOrHeader:
        '<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no, maximum-scale=1" />',
      targetNote: "meta[name='viewport']",
    },
  },
  {
    ruleId: "A11Y-011",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Undersized interactive tap target (< 48x48px)",
    description:
      "Automated rendered box check measuring buttons, links, and inputs in Chromium and flagging touch targets narrower or shorter than 48×48px (below 24×24px WCAG 2.2 AA minimum escalated to high).",
    whyItMatters:
      "Tiny tap targets cause mis-taps for mobile users, thumb navigation, and users with motor tremors.",
    howToFix:
      "Increase padding or min-height/min-width to at least 44–48px around clickable controls.",
    manualReviewNotes: [
      "Verify spacing around inline prose links stays clear so adjacent links are easy to tap on touchscreens.",
      ...AUTOMATED_A11Y_MANUAL_CHECKLIST,
    ],
    fixtures: {
      passingHtmlOrHeader:
        '<button style="min-width:48px;min-height:48px">Confirm</button>',
      failingHtmlOrHeader:
        '<button style="width:18px;height:18px;padding:0">x</button>',
      targetNote: "Rendered interactive bounding box size",
    },
  },
  {
    ruleId: "A11Y-012",
    version: RULE_REGISTRY_VERSION,
    category: "accessibility",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Additional axe-core WCAG 2.2 AA rendered violations",
    description:
      "Runs full rendered axe-core WCAG 2.0/2.1/2.2 A & AA rules inside the sandboxed browser and surfaces remaining DOM/ARIA violations alongside required manual review checks.",
    whyItMatters:
      "Captures complex ARIA role, table header, iframe title, and attribute pairing failures beyond static tag linting.",
    howToFix:
      "Resolve the specific failing node reported by axe-core and verify with a follow-up manual keyboard pass.",
    manualReviewNotes: [...AUTOMATED_A11Y_MANUAL_CHECKLIST],
    fixtures: {
      passingHtmlOrHeader:
        '<html lang="en"><main><h1>Accessible Page</h1></main></html>',
      failingHtmlOrHeader: '<div role="checkbox">Invalid missing aria-checked</div>',
      targetNote: "Rendered axe-core WCAG 2.2 AA audit",
    },
  },

  // ===========================================================================
  // 6. BASIC SECURITY HYGIENE (SEC-001 .. SEC-006) — Passive, Unscored, No Attacks
  // ===========================================================================
  {
    ruleId: "SEC-001",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "quick",
    isScored: false,
    automated: true,
    title: "Strict-Transport-Security (HSTS) header missing",
    description:
      "Passive HTTP header check (informational, excluded from score) reporting missing Strict-Transport-Security on HTTPS responses.",
    whyItMatters:
      "HSTS instructs browsers to stick to HTTPS automatically after first visit, preventing accidental downgrade requests.",
    howToFix:
      "Send Strict-Transport-Security: max-age=31536000; includeSubDomains over HTTPS.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "strict-transport-security: max-age=31536000",
      failingHtmlOrHeader: "(header omitted on HTTPS 200 response)",
      targetNote: "Passive HTTP response header",
    },
  },
  {
    ruleId: "SEC-002",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "moderate",
    isScored: false,
    automated: true,
    title: "Content-Security-Policy (CSP) header missing",
    description:
      "Passive HTTP header check (informational, excluded from score) reporting missing Content-Security-Policy header.",
    whyItMatters:
      "CSP limits script and frame origins as defense-in-depth against cross-site injection.",
    howToFix:
      "Define an explicit Content-Security-Policy header matching your scripts, styles, and frames.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "content-security-policy: default-src 'self'",
      failingHtmlOrHeader: "(header omitted)",
      targetNote: "Passive HTTP response header",
    },
  },
  {
    ruleId: "SEC-003",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "quick",
    isScored: false,
    automated: true,
    title: "Clickjacking defense missing (X-Frame-Options or CSP frame-ancestors)",
    description:
      "Passive HTTP header check (informational, excluded from score) verifying X-Frame-Options or Content-Security-Policy frame-ancestors.",
    whyItMatters:
      "Without frame restrictions, third-party sites can embed interactive pages inside invisible iframes.",
    howToFix:
      "Set X-Frame-Options: DENY (or SAMEORIGIN) alongside CSP frame-ancestors.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "x-frame-options: DENY",
      failingHtmlOrHeader: "(no X-Frame-Options or frame-ancestors)",
      targetNote: "Passive HTTP response header",
    },
  },
  {
    ruleId: "SEC-004",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "quick",
    isScored: false,
    automated: true,
    title: "X-Content-Type-Options: nosniff header missing",
    description:
      "Passive HTTP header check (informational, excluded from score) verifying X-Content-Type-Options: nosniff.",
    whyItMatters:
      "Prevents older browser MIME-sniffing from executing non-script assets as active JavaScript.",
    howToFix: "Add X-Content-Type-Options: nosniff to HTTP responses.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "x-content-type-options: nosniff",
      failingHtmlOrHeader: "(header omitted)",
      targetNote: "Passive HTTP response header",
    },
  },
  {
    ruleId: "SEC-005",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "quick",
    isScored: false,
    automated: true,
    title: "Referrer-Policy header missing",
    description:
      "Passive HTTP header check (informational, excluded from score) reporting missing Referrer-Policy header.",
    whyItMatters:
      "Explicit Referrer-Policy prevents full internal URLs/query parameters from leaking on outbound navigation.",
    howToFix: "Set Referrer-Policy: strict-origin-when-cross-origin.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "referrer-policy: strict-origin-when-cross-origin",
      failingHtmlOrHeader: "(header omitted)",
      targetNote: "Passive HTTP response header",
    },
  },
  {
    ruleId: "SEC-006",
    version: RULE_REGISTRY_VERSION,
    category: "security",
    defaultSeverity: "info",
    effort: "quick",
    isScored: false,
    automated: true,
    title: "Permissions-Policy header missing",
    description:
      "Passive HTTP header check (informational, excluded from score) verifying browser feature restrictions via Permissions-Policy.",
    whyItMatters:
      "Permissions-Policy disables unused hardware sensors (camera, microphone, geolocation) inside embedded frames.",
    howToFix:
      "Send Permissions-Policy: camera=(), microphone=(), geolocation=() unless features are intentionally used.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        "permissions-policy: camera=(), microphone=(), geolocation=()",
      failingHtmlOrHeader: "(header omitted)",
      targetNote: "Passive HTTP response header",
    },
  },
  // ===========================================================================
  // 7. PERFORMANCE & RESOURCE HYGIENE (PERF-012 .. PERF-017)
  // ===========================================================================
  {
    ruleId: "PERF-012",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Heavy JavaScript payload or excessive script count",
    description:
      "Flags pages loading heavy script bundles (>300 KB compressed/total script weight or excessive blocking script tags) that delay main-thread hydration and Total Blocking Time.",
    whyItMatters:
      "Large JavaScript bundles saturate network bandwidth and block main-thread parsing, hurting TBT, INP, and LCP.",
    howToFix:
      "Code-split non-critical routes, lazy-load heavy third-party widgets, and trim unused dependencies.",
    manualReviewNotes: [
      "Audit bundle composition to ensure analytics/embed scripts load after hydration.",
    ],
    fixtures: {
      passingHtmlOrHeader: '<script src="/app.min.js" defer></script>',
      failingHtmlOrHeader: '<script src="/vendor-huge-900kb.js"></script>',
      targetNote: "Script payload and script tag budget",
    },
  },
  {
    ruleId: "PERF-013",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "high",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Render-blocking stylesheets or synchronous head scripts",
    description:
      "Detects synchronous <script src> elements in <head> without defer/async/module and excessive blocking external stylesheets reported by Lighthouse or static HTML.",
    whyItMatters:
      "Render-blocking assets pause first paint until network downloads and CSSOM/JS execution finish.",
    howToFix:
      "Add defer or type=module to non-critical head scripts and inline critical CSS while deferring non-critical styles.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: '<head><script src="/boot.js" defer></script></head>',
      failingHtmlOrHeader: '<head><script src="/sync-widget.js"></script></head>',
      targetNote: "Document <head> render-blocking resources",
    },
  },
  {
    ruleId: "PERF-014",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "medium",
    effort: "moderate",
    isScored: true,
    automated: true,
    title: "Significant unused JavaScript or CSS bytes",
    description:
      "Surfaces Lighthouse coverage insights when >50 KB of downloaded JavaScript or CSS goes unused during initial page load.",
    whyItMatters:
      "Shipping unused code wastes download bytes, parse time, and memory on mobile devices.",
    howToFix:
      "Tree-shake dead imports, purge unused CSS utilities, and split route-specific styles/components.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "/* Route-scoped CSS chunk (4 KB) */",
      failingHtmlOrHeader: "/* Legacy bundle (180 KB unused bytes on landing) */",
      targetNote: "Lighthouse unused-javascript / unused-css-rules",
    },
  },
  {
    ruleId: "PERF-015",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Web fonts missing font-display or preload hints",
    description:
      "Checks @font-face rules and Google Font stylesheets for font-display: swap/optional and excessive un-preloaded custom font requests.",
    whyItMatters:
      "Fonts without font-display cause invisible text (FOIT) and late layout shifts when fallback glyphs swap.",
    howToFix:
      "Set font-display: swap (or optional) in @font-face / Google Fonts display=swap and preload primary headings font.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader:
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&display=swap" />',
      failingHtmlOrHeader:
        '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter" />',
      targetNote: "Web font stylesheets and @font-face declarations",
    },
  },
  {
    ruleId: "PERF-016",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "medium",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Text response missing gzip or brotli compression",
    description:
      "Checks HTTP Content-Encoding headers and Lighthouse text-compression diagnostics on HTML/text responses larger than 1.4 KB.",
    whyItMatters:
      "Uncompressed HTML, CSS, and JS payloads take 3–5x longer to transfer over cellular networks.",
    howToFix:
      "Enable Brotli (br) or gzip compression at the CDN, reverse proxy, or server response layer.",
    manualReviewNotes: [],
    fixtures: {
      passingHtmlOrHeader: "content-encoding: br",
      failingHtmlOrHeader: "content-encoding: identity (84 KB HTML)",
      targetNote: "HTTP response compression header",
    },
  },
  {
    ruleId: "PERF-017",
    version: RULE_REGISTRY_VERSION,
    category: "performance",
    defaultSeverity: "low",
    effort: "quick",
    isScored: true,
    automated: true,
    title: "Missing or suboptimal Cache-Control policy on page or static assets",
    description:
      "Reports absent Cache-Control headers on public document responses or static asset diagnostics with weak cache lifetimes from Lighthouse.",
    whyItMatters:
      "Proper cache headers reduce repeat-visit latency and edge origin load.",
    howToFix:
      "Serve versioned static assets with public, max-age=31536000, immutable and public pages with s-maxage + stale-while-revalidate.",
    manualReviewNotes: [
      "Private authenticated dashboards should intentionally keep no-store / private headers.",
    ],
    fixtures: {
      passingHtmlOrHeader:
        "cache-control: public, max-age=300, stale-while-revalidate=60",
      failingHtmlOrHeader: "(cache-control header omitted)",
      targetNote: "HTTP Cache-Control header & Lighthouse cache audit",
    },
  },
] as const;

export const RULE_BY_ID: ReadonlyMap<string, RuleMetadata> = new Map(
  RULE_REGISTRY.map((rule) => [rule.ruleId, rule])
);

export function getRuleMeta(ruleId: string): RuleMetadata | undefined {
  return RULE_BY_ID.get(ruleId);
}

export function listRulesByCategory(category: RuleCategory): readonly RuleMetadata[] {
  return RULE_REGISTRY.filter((rule) => rule.category === category);
}

export function createFindingFingerprint(
  draft: Pick<AnalyzerFindingDraft, "ruleId" | "pageUrl" | "selector" | "snippet">
): string {
  const raw = `${draft.ruleId}::${draft.pageUrl}::${draft.selector}::${draft.snippet.slice(0, 120)}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${draft.ruleId}-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
