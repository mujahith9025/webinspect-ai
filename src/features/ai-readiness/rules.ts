export const AI_READINESS_RULES_VERSION = "2026-12-05.1" as const;
export const AI_READINESS_LAST_CHECKED = "2026-12-05" as const;

export type CrawlerPurpose = "search" | "user_request" | "training";
export type StandardStatus = "documented" | "experimental";
export type RobotsComplianceLevel = "honors" | "generally_ignores" | "may_bypass";

export interface DocumentedAiCrawlerSpec {
  id: string;
  operator: string;
  token: string;
  purpose: CrawlerPurpose;
  tokenType: "user_agent" | "control_token";
  compliance: RobotsComplianceLevel;
  description: string;
  sourceLabel: string;
  sourceUrl: string;
  ipListUrl: string | null;
  lastChecked: string;
  standardStatus: StandardStatus;
  caveat: string | null;
}

export interface AiReadinessChecklistRule {
  id: string;
  version: string;
  title: string;
  category:
    | "robots_access"
    | "page_controls"
    | "js_rendering"
    | "structured_data"
    | "clarity"
    | "experimental";
  standardStatus: StandardStatus;
  sourceLabel: string;
  sourceUrl: string;
  lastChecked: string;
  summary: string;
  noRankingGuaranteeNote: string;
}

export const DOCUMENTED_AI_CRAWLERS: readonly DocumentedAiCrawlerSpec[] = [
  // OpenAI
  {
    id: "openai-search",
    operator: "OpenAI",
    token: "OAI-SearchBot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Indexes pages to surface links and summaries in ChatGPT search.",
    sourceLabel: "OpenAI Bots Documentation",
    sourceUrl: "https://platform.openai.com/docs/bots",
    ipListUrl: "https://openai.com/searchbot.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Propagation typically takes up to ~24 hours.",
  },
  {
    id: "openai-user",
    operator: "OpenAI",
    token: "ChatGPT-User",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "honors",
    description: "On-demand user-triggered fetcher for ChatGPT and Custom GPT actions.",
    sourceLabel: "OpenAI Bots Documentation",
    sourceUrl: "https://platform.openai.com/docs/bots",
    ipListUrl: "https://openai.com/chatgpt-user.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "openai-training",
    operator: "OpenAI",
    token: "GPTBot",
    purpose: "training",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Crawls public pages for generative foundation model training.",
    sourceLabel: "OpenAI Bots Documentation",
    sourceUrl: "https://platform.openai.com/docs/bots",
    ipListUrl: "https://openai.com/gptbot.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Blocking GPTBot does not block OAI-SearchBot.",
  },

  // Anthropic
  {
    id: "anthropic-search",
    operator: "Anthropic",
    token: "Claude-SearchBot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Indexes web pages to improve search accuracy in Claude.",
    sourceLabel: "Anthropic Crawler Documentation",
    sourceUrl: "https://support.anthropic.com/",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Honors robots.txt and Crawl-delay independently per subdomain.",
  },
  {
    id: "anthropic-user",
    operator: "Anthropic",
    token: "Claude-User",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Fetches pages on demand when a user requests live web retrieval.",
    sourceLabel: "Anthropic Crawler Documentation",
    sourceUrl: "https://support.anthropic.com/",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "anthropic-training",
    operator: "Anthropic",
    token: "ClaudeBot",
    purpose: "training",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Collects web content for AI model training and safety research.",
    sourceLabel: "Anthropic Crawler Documentation",
    sourceUrl: "https://support.anthropic.com/",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Blocking ClaudeBot does not block Claude-SearchBot or Claude-User.",
  },

  // Google
  {
    id: "google-search",
    operator: "Google",
    token: "Googlebot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description:
      "Core Google Search crawler supporting Search & AI Overviews eligibility.",
    sourceLabel: "Google Search Central — Crawlers",
    sourceUrl:
      "https://developers.google.com/search/docs/crawling-indexing/overview-google-crawlers",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat:
      "AI Overviews / AI Mode also depend on page-level nosnippet/max-snippet controls.",
  },
  {
    id: "google-training",
    operator: "Google",
    token: "Google-Extended",
    purpose: "training",
    tokenType: "control_token",
    compliance: "honors",
    description:
      "Product token controlling Gemini training & non-Search Vertex AI grounding.",
    sourceLabel: "Google Search Central — Google-Extended",
    sourceUrl:
      "https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat:
      "Standalone robots.txt token (not a separate HTTP User-Agent); blocking does not hurt Google Search indexing.",
  },

  // Perplexity
  {
    id: "perplexity-search",
    operator: "Perplexity",
    token: "PerplexityBot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Indexes pages for Perplexity search citations (not pre-training).",
    sourceLabel: "Perplexity Crawlers Documentation",
    sourceUrl: "https://docs.perplexity.ai/guides/bots",
    ipListUrl: "https://www.perplexity.ai/perplexitybot.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Propagation up to 24 hours; not used for foundation model training.",
  },
  {
    id: "perplexity-user",
    operator: "Perplexity",
    token: "Perplexity-User",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "generally_ignores",
    description: "Real-time on-demand fetcher triggered by an active user prompt.",
    sourceLabel: "Perplexity Crawlers Documentation",
    sourceUrl: "https://docs.perplexity.ai/guides/bots",
    ipListUrl: "https://www.perplexity.ai/perplexity-user.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat:
      "Documented as generally ignoring robots.txt; WAF/CDN IP rules are required if blocking live user fetches.",
  },

  // Apple
  {
    id: "apple-search",
    operator: "Apple",
    token: "Applebot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Crawls web pages for Spotlight, Siri, and Safari search.",
    sourceLabel: "Apple Support — About Applebot",
    sourceUrl: "https://support.apple.com/en-us/119829",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "apple-training",
    operator: "Apple",
    token: "Applebot-Extended",
    purpose: "training",
    tokenType: "control_token",
    compliance: "honors",
    description:
      "Opt-out token for Apple foundational model training across Apple Intelligence.",
    sourceLabel: "Apple Support — About Applebot",
    sourceUrl: "https://support.apple.com/en-us/119829",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Control token; disallowing leaves Applebot search discovery active.",
  },

  // Meta
  {
    id: "meta-search",
    operator: "Meta",
    token: "meta-webindexer",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Web search indexing crawler separated from link previews.",
    sourceLabel: "Meta Web Crawlers Documentation",
    sourceUrl: "https://developers.facebook.com/docs/sharing/webmasters/web-crawlers",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "meta-user",
    operator: "Meta",
    token: "meta-externalfetcher",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "may_bypass",
    description:
      "Fetches individual URLs dynamically at an assistant user's explicit request.",
    sourceLabel: "Meta Web Crawlers Documentation",
    sourceUrl: "https://developers.facebook.com/docs/sharing/webmasters/web-crawlers",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Documented as user-initiated fetcher that may bypass robots.txt rules.",
  },
  {
    id: "meta-training",
    operator: "Meta",
    token: "meta-externalagent",
    purpose: "training",
    tokenType: "user_agent",
    compliance: "honors",
    description:
      "Crawls web content to train Meta foundation models and improve products.",
    sourceLabel: "Meta Web Crawlers Documentation",
    sourceUrl: "https://developers.facebook.com/docs/sharing/webmasters/web-crawlers",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Caches robots.txt up to 24 hours.",
  },

  // Amazon
  {
    id: "amazon-search",
    operator: "Amazon",
    token: "Amzn-SearchBot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Search indexing crawler supporting Alexa web search answers.",
    sourceLabel: "Amazonbot Documentation",
    sourceUrl: "https://developer.amazon.com/amazonbot",
    ipListUrl: "https://developer.amazon.com/amazonbot/ip-addresses/",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "amazon-user",
    operator: "Amazon",
    token: "Amzn-User",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "honors",
    description:
      "On-demand user-triggered fetcher for live Alexa / assistant retrieval.",
    sourceLabel: "Amazonbot Documentation",
    sourceUrl: "https://developer.amazon.com/amazonbot",
    ipListUrl: "https://developer.amazon.com/amazonbot/ip-addresses/",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },
  {
    id: "amazon-training",
    operator: "Amazon",
    token: "Amazonbot",
    purpose: "training",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Crawls web content to train Amazon AI models and improve services.",
    sourceLabel: "Amazonbot Documentation",
    sourceUrl: "https://developer.amazon.com/amazonbot",
    ipListUrl: "https://developer.amazon.com/amazonbot/ip-addresses/",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Also respects meta robots noindex/noarchive.",
  },

  // Common Crawl
  {
    id: "commoncrawl-training",
    operator: "Common Crawl",
    token: "CCBot",
    purpose: "training",
    tokenType: "user_agent",
    compliance: "honors",
    description:
      "Non-profit open web corpus frequently used in academic and AI pre-training.",
    sourceLabel: "Common Crawl FAQ",
    sourceUrl: "https://commoncrawl.org/faq/",
    ipListUrl: "https://index.commoncrawl.org/ccbot.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: null,
  },

  // DuckDuckGo
  {
    id: "duckduckgo-user",
    operator: "DuckDuckGo",
    token: "DuckAssistBot",
    purpose: "user_request",
    tokenType: "user_agent",
    compliance: "honors",
    description:
      "On-demand retrieval bot for AI-assisted answers in DuckDuckGo Search.",
    sourceLabel: "DuckDuckGo DuckAssistBot Docs",
    sourceUrl: "https://duckduckgo.com/duckduckgo-help-pages/results/duckassistbot/",
    ipListUrl: "https://duckduckgo.com/duckassistbot.json",
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat:
      "Honors robots.txt (propagation up to 72 hours); not a bulk training scraper.",
  },

  // You.com
  {
    id: "you-search",
    operator: "You.com",
    token: "YouBot",
    purpose: "search",
    tokenType: "user_agent",
    compliance: "honors",
    description: "Discovers and indexes web pages for You.com AI search summaries.",
    sourceLabel: "You.com YouBot Documentation",
    sourceUrl: "https://you.com/docs/youbot",
    ipListUrl: null,
    lastChecked: AI_READINESS_LAST_CHECKED,
    standardStatus: "documented",
    caveat: "Caches robots.txt ~30 minutes and honors Crawl-delay.",
  },
] as const;

export const AI_READINESS_CHECKLIST_CATALOG: readonly AiReadinessChecklistRule[] = [
  {
    id: "AI-CHK-001",
    version: AI_READINESS_RULES_VERSION,
    title: "RFC 9309 robots.txt intent vs accidental search blocking",
    category: "robots_access",
    standardStatus: "documented",
    sourceLabel: "IETF RFC 9309 — Robots Exclusion Protocol (Sep 2022)",
    sourceUrl: "https://www.rfc-editor.org/rfc/rfc9309",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Checks whether Search, User-Request, and Training tokens reflect deliberate rules under RFC 9309 longest-match precedence without unintended wildcard `*` locks.",
    noRankingGuaranteeNote:
      "Controls crawler eligibility only; allowing bots never guarantees search rankings or citations.",
  },
  {
    id: "AI-CHK-002",
    version: AI_READINESS_RULES_VERSION,
    title: "Page-level meta robots & X-Robots-Tag snippet controls",
    category: "page_controls",
    standardStatus: "documented",
    sourceLabel: "Google Search Central — Robots Meta Tag & X-Robots-Tag",
    sourceUrl:
      "https://developers.google.com/search/docs/crawling-indexing/robots-meta-tag",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Detects page-level `noindex`, `nosnippet`, `max-snippet`, and `data-nosnippet` controls that restrict indexing or AI answer snippets.",
    noRankingGuaranteeNote:
      "Technical preview/indexing policy signal only; no citation or inclusion promise.",
  },
  {
    id: "AI-CHK-003",
    version: AI_READINESS_RULES_VERSION,
    title: "Meaningful primary copy accessible in raw HTML without JavaScript",
    category: "js_rendering",
    standardStatus: "documented",
    sourceLabel: "Google Search Central — JavaScript SEO Basics",
    sourceUrl:
      "https://developers.google.com/search/docs/crawling-indexing/javascript/javascript-seo-basics",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Compares server-returned static HTML words and headings against post-JavaScript rendered DOM so non-JS fetchers can read primary content.",
    noRankingGuaranteeNote:
      "Improves reliable HTML extraction across fetchers; does not guarantee citation placement.",
  },
  {
    id: "AI-CHK-004",
    version: AI_READINESS_RULES_VERSION,
    title: "Valid JSON-LD structured data matching visible page copy",
    category: "structured_data",
    standardStatus: "documented",
    sourceLabel: "Google Search Central — Intro to Structured Data",
    sourceUrl:
      "https://developers.google.com/search/docs/appearance/structured-data/intro-structured-data",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Verifies parseable JSON-LD `@type` entities and confirms declared headline, title, description, or author values appear in visible text.",
    noRankingGuaranteeNote:
      "Structured data describes page entities accurately; not required for or guaranteed to trigger AI citations.",
  },
  {
    id: "AI-CHK-005",
    version: AI_READINESS_RULES_VERSION,
    title: "Clarity signals: descriptive title, heading order, author & date",
    category: "clarity",
    standardStatus: "documented",
    sourceLabel: "Schema.org Article & HTML Living Standard",
    sourceUrl: "https://schema.org/Article",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Inspects whether pages carry specific non-boilerplate `<title>` tags, clean H1-to-H3 structure, and clear author/date metadata on editorial content.",
    noRankingGuaranteeNote:
      "Editorial clarity assists human and automated comprehension without promising model selection.",
  },
  {
    id: "AI-CHK-006",
    version: AI_READINESS_RULES_VERSION,
    title: "Optional /llms.txt & /llms-full.txt Markdown index (Experimental)",
    category: "experimental",
    standardStatus: "experimental",
    sourceLabel: "llmstxt.org Specification Proposal (Sep 2024)",
    sourceUrl: "https://llmstxt.org/",
    lastChecked: AI_READINESS_LAST_CHECKED,
    summary:
      "Reports whether `/llms.txt` or `/llms-full.txt` exists cleanly as plain Markdown. Community proposal only; absence incurs zero penalty.",
    noRankingGuaranteeNote:
      "Experimental convention — optional convenience for agent retrieval with zero health score penalty.",
  },
] as const;
