import {
  AI_READINESS_RULES_VERSION,
  type CrawlerPurpose,
  DOCUMENTED_AI_CRAWLERS,
  type DocumentedAiCrawlerSpec,
} from "@/features/ai-readiness/rules";

interface ParsedDirective {
  type: "allow" | "disallow";
  pattern: string;
  lineNumber: number;
}

interface ParsedGroup {
  userAgents: string[];
  directives: ParsedDirective[];
  crawlDelaySeconds: number | null;
}

export interface Rfc9309Evaluation {
  token: string;
  path: string;
  allowed: boolean;
  matchedGroupAgent: string | null;
  matchedDirective: ParsedDirective | null;
  matchedLength: number;
  reason: string;
}

export type MatrixCellStatus =
  "allowed" | "blocked" | "ignores_robots_txt" | "may_bypass" | "not_applicable";

export interface RobotsMatrixCell {
  purpose: CrawlerPurpose;
  spec: DocumentedAiCrawlerSpec | null;
  robotsRuleAllowed: boolean | null;
  effectiveStatus: MatrixCellStatus;
  matchedGroupAgent: string | null;
  matchedDirectiveText: string | null;
  matchedLineNumber: number | null;
  reason: string;
}

export interface RobotsOperatorMatrixRow {
  operator: string;
  sourceLabel: string;
  sourceUrl: string;
  lastChecked: string;
  cells: Record<CrawlerPurpose, RobotsMatrixCell>;
}

export interface RobotsAccessMatrixReport {
  rulesVersion: string;
  targetPath: string;
  robotsTxtPresent: boolean;
  robotsHttpStatus: number | null;
  operators: RobotsOperatorMatrixRow[];
  summary: {
    searchAllowedCount: number;
    searchTotalCount: number;
    userRequestAllowedCount: number;
    userRequestTotalCount: number;
    trainingAllowedCount: number;
    trainingTotalCount: number;
  };
}

/**
 * Parses `robots.txt` into user-agent groups strictly following RFC 9309 Section 2.1:
 * consecutive `User-agent:` lines share the same rule block.
 */
export function parseRobotsTxtGroups(rawText: string): ParsedGroup[] {
  const groups: ParsedGroup[] = [];
  let currentGroup: ParsedGroup | null = null;
  let seenDirectiveInCurrentGroup = false;

  const lines = (rawText ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const lineWithoutComment = lines[i].replace(/#.*$/, "").trim();
    if (!lineWithoutComment) {
      continue;
    }

    const colonIdx = lineWithoutComment.indexOf(":");
    if (colonIdx === -1) continue;

    const field = lineWithoutComment.slice(0, colonIdx).trim().toLowerCase();
    const value = lineWithoutComment.slice(colonIdx + 1).trim();

    if (field === "user-agent") {
      const normalizedAgent = value.toLowerCase();
      if (!normalizedAgent) continue;

      if (!currentGroup || seenDirectiveInCurrentGroup) {
        currentGroup = {
          userAgents: [normalizedAgent],
          directives: [],
          crawlDelaySeconds: null,
        };
        groups.push(currentGroup);
        seenDirectiveInCurrentGroup = false;
      } else {
        currentGroup.userAgents.push(normalizedAgent);
      }
      continue;
    }

    if (!currentGroup) continue;

    if (field === "allow" || field === "disallow") {
      seenDirectiveInCurrentGroup = true;
      // RFC 9309 Section 2.2.2: Empty Disallow line ignores the directive (allows crawling).
      if (field === "disallow" && value === "") {
        continue;
      }
      if (value) {
        currentGroup.directives.push({
          type: field,
          pattern: value,
          lineNumber: i + 1,
        });
      }
    } else if (field === "crawl-delay") {
      seenDirectiveInCurrentGroup = true;
      const num = Number.parseFloat(value);
      if (Number.isFinite(num) && num >= 0) {
        currentGroup.crawlDelaySeconds = num;
      }
    }
  }

  return groups;
}

/**
 * Matches a single RFC 9309 path pattern (supporting `*` wildcards and `$` end anchor)
 * against a request URL path+query. Returns specificity score (matched rule length) or -1.
 */
function matchRobotsPatternLength(pathWithQuery: string, pattern: string): number {
  if (!pattern) return -1;

  const endAnchored = pattern.endsWith("$");
  const cleanPattern = endAnchored ? pattern.slice(0, -1) : pattern;
  const escaped = cleanPattern
    .split("*")
    .map((segment) => segment.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");

  const regex = new RegExp(`^${escaped}${endAnchored ? "$" : ""}`);
  if (!regex.test(pathWithQuery)) {
    return -1;
  }

  // RFC 9309 specificity = octet/character length of the rule pattern string.
  return pattern.length;
}

/**
 * Evaluates URL access for a specific User-Agent token under RFC 9309 precedence:
 * 1. Specific user-agent groups override `*` (all matching records combined per RFC 9309).
 * 2. Longest matching rule path wins regardless of line order.
 * 3. Identical match length tie resolves in favor of `Allow`.
 * 4. No matching rule defaults to `Allow`.
 */
export function evaluateRfc9309Access(params: {
  robotsTxtRaw: string | null | undefined;
  robotsHttpStatus?: number | null;
  userAgentToken: string;
  targetPath?: string;
}): Rfc9309Evaluation {
  const path = params.targetPath?.trim()
    ? params.targetPath.startsWith("/")
      ? params.targetPath
      : `/${params.targetPath}`
    : "/";

  const status = params.robotsHttpStatus ?? null;
  if (status !== null && (status === 401 || status === 403 || status >= 500)) {
    return {
      token: params.userAgentToken,
      path,
      allowed: false,
      matchedGroupAgent: null,
      matchedDirective: null,
      matchedLength: 0,
      reason: `robots.txt returned HTTP ${status}; RFC 9309 treats auth/5xx as complete disallow.`,
    };
  }

  const raw = params.robotsTxtRaw?.trim() ?? "";
  if (!raw || (status !== null && status >= 400 && status < 500)) {
    return {
      token: params.userAgentToken,
      path,
      allowed: true,
      matchedGroupAgent: null,
      matchedDirective: null,
      matchedLength: 0,
      reason: "No active robots.txt rules (HTTP 404/empty) -> allowed by default.",
    };
  }

  const groups = parseRobotsTxtGroups(raw);
  const needle = params.userAgentToken.toLowerCase();

  // Collect specific matching groups (RFC 9309 Section 2.2.1: longest product token match)
  let bestAgentMatchLen = 0;
  let matchedSpecificGroups: ParsedGroup[] = [];

  for (const group of groups) {
    for (const agent of group.userAgents) {
      if (agent === "*") continue;
      if (needle === agent || needle.includes(agent) || agent.includes(needle)) {
        if (agent.length > bestAgentMatchLen) {
          bestAgentMatchLen = agent.length;
          matchedSpecificGroups = [group];
        } else if (agent.length === bestAgentMatchLen) {
          matchedSpecificGroups.push(group);
        }
      }
    }
  }

  const activeGroups =
    matchedSpecificGroups.length > 0
      ? matchedSpecificGroups
      : groups.filter((g) => g.userAgents.includes("*"));

  const matchedGroupLabel =
    matchedSpecificGroups.length > 0
      ? (matchedSpecificGroups[0].userAgents.find((a) => a !== "*") ??
        params.userAgentToken)
      : activeGroups.length > 0
        ? "*"
        : null;

  if (activeGroups.length === 0) {
    return {
      token: params.userAgentToken,
      path,
      allowed: true,
      matchedGroupAgent: null,
      matchedDirective: null,
      matchedLength: 0,
      reason: "No matching User-agent or wildcard group -> allowed by default.",
    };
  }

  const allDirectives = activeGroups.flatMap((g) => g.directives);
  let bestDirective: ParsedDirective | null = null;
  let bestLen = -1;

  for (const directive of allDirectives) {
    const matchLen = matchRobotsPatternLength(path, directive.pattern);
    if (matchLen < 0) continue;

    if (
      matchLen > bestLen ||
      // RFC 9309 Section 2.2.2: identical path match lengths resolve to `Allow`.
      (matchLen === bestLen &&
        directive.type === "allow" &&
        bestDirective?.type === "disallow")
    ) {
      bestLen = matchLen;
      bestDirective = directive;
    }
  }

  if (!bestDirective) {
    return {
      token: params.userAgentToken,
      path,
      allowed: true,
      matchedGroupAgent: matchedGroupLabel,
      matchedDirective: null,
      matchedLength: 0,
      reason: `Matched group [${matchedGroupLabel}], no Disallow path matched '${path}'.`,
    };
  }

  const allowed = bestDirective.type === "allow";
  return {
    token: params.userAgentToken,
    path,
    allowed,
    matchedGroupAgent: matchedGroupLabel,
    matchedDirective: bestDirective,
    matchedLength: bestLen,
    reason: `RFC 9309 longest match (${bestLen} chars) in [${matchedGroupLabel}]: ${
      allowed ? "Allow" : "Disallow"
    } ${bestDirective.pattern} (line ${bestDirective.lineNumber}).`,
  };
}

export function buildRobotsAccessMatrix(params: {
  robotsTxtRaw: string | null | undefined;
  robotsHttpStatus?: number | null;
  targetPath?: string;
}): RobotsAccessMatrixReport {
  const targetPath = params.targetPath?.trim() || "/";
  const operatorOrder: string[] = [];
  const specsByOperator = new Map<string, DocumentedAiCrawlerSpec[]>();

  for (const spec of DOCUMENTED_AI_CRAWLERS) {
    if (!specsByOperator.has(spec.operator)) {
      operatorOrder.push(spec.operator);
      specsByOperator.set(spec.operator, []);
    }
    specsByOperator.get(spec.operator)!.push(spec);
  }

  let searchAllowedCount = 0;
  let searchTotalCount = 0;
  let userRequestAllowedCount = 0;
  let userRequestTotalCount = 0;
  let trainingAllowedCount = 0;
  let trainingTotalCount = 0;

  const operators: RobotsOperatorMatrixRow[] = operatorOrder.map((operator) => {
    const specs = specsByOperator.get(operator)!;
    const primary = specs[0];

    function buildCell(purpose: CrawlerPurpose): RobotsMatrixCell {
      const spec = specs.find((s) => s.purpose === purpose) ?? null;
      if (!spec) {
        return {
          purpose,
          spec: null,
          robotsRuleAllowed: null,
          effectiveStatus: "not_applicable",
          matchedGroupAgent: null,
          matchedDirectiveText: null,
          matchedLineNumber: null,
          reason: "Operator does not document a separate token for this purpose.",
        };
      }

      const evaluation = evaluateRfc9309Access({
        robotsTxtRaw: params.robotsTxtRaw,
        robotsHttpStatus: params.robotsHttpStatus,
        userAgentToken: spec.token,
        targetPath,
      });

      let effectiveStatus: MatrixCellStatus = evaluation.allowed
        ? "allowed"
        : "blocked";
      let reason = evaluation.reason;

      if (spec.compliance === "generally_ignores" && !evaluation.allowed) {
        effectiveStatus = "ignores_robots_txt";
        reason = `${spec.token} is disallowed in robots.txt, but ${spec.operator} documents it generally ignores robots.txt for live user prompts (WAF/IP filtering needed).`;
      } else if (spec.compliance === "may_bypass" && !evaluation.allowed) {
        effectiveStatus = "may_bypass";
        reason = `${spec.token} is disallowed in robots.txt, but ${spec.operator} documents user-initiated fetchers may bypass robots.txt.`;
      } else if (spec.compliance === "generally_ignores" && evaluation.allowed) {
        effectiveStatus = "ignores_robots_txt";
        reason = `${spec.token} allows access (and operator notes live user-request fetches generally bypass robots.txt).`;
      }

      if (purpose === "search") {
        searchTotalCount += 1;
        if (evaluation.allowed) searchAllowedCount += 1;
      } else if (purpose === "user_request") {
        userRequestTotalCount += 1;
        if (evaluation.allowed || spec.compliance !== "honors") {
          userRequestAllowedCount += 1;
        }
      } else if (purpose === "training") {
        trainingTotalCount += 1;
        if (evaluation.allowed) trainingAllowedCount += 1;
      }

      return {
        purpose,
        spec,
        robotsRuleAllowed: evaluation.allowed,
        effectiveStatus,
        matchedGroupAgent: evaluation.matchedGroupAgent,
        matchedDirectiveText: evaluation.matchedDirective
          ? `${evaluation.matchedDirective.type === "allow" ? "Allow" : "Disallow"}: ${evaluation.matchedDirective.pattern}`
          : null,
        matchedLineNumber: evaluation.matchedDirective?.lineNumber ?? null,
        reason,
      };
    }

    return {
      operator,
      sourceLabel: primary.sourceLabel,
      sourceUrl: primary.sourceUrl,
      lastChecked: primary.lastChecked,
      cells: {
        search: buildCell("search"),
        user_request: buildCell("user_request"),
        training: buildCell("training"),
      },
    };
  });

  return {
    rulesVersion: AI_READINESS_RULES_VERSION,
    targetPath,
    robotsTxtPresent: Boolean(
      params.robotsTxtRaw && params.robotsTxtRaw.trim().length > 0
    ),
    robotsHttpStatus: params.robotsHttpStatus ?? null,
    operators,
    summary: {
      searchAllowedCount,
      searchTotalCount,
      userRequestAllowedCount,
      userRequestTotalCount,
      trainingAllowedCount,
      trainingTotalCount,
    },
  };
}

export interface RobotsDraftConfig {
  allowSearchBots: boolean;
  allowUserRequestBots: boolean;
  allowTrainingBots: boolean;
  overrides?: Record<string, "allow" | "disallow">;
  sharedDisallowedPaths?: string[];
  sitemapUrl?: string | null;
}

/**
 * Generates an RFC 9309 `robots.txt` draft strictly for review — never auto-applied.
 */
export function generateRobotsTxtDraft(config: RobotsDraftConfig): string {
  const lines: string[] = [
    "# =============================================================================",
    "# DRAFT robots.txt — REVIEW BEFORE DEPLOYING (never auto-applied by WebInspect AI)",
    `# Rules Reference Version: ${AI_READINESS_RULES_VERSION}`,
    `# Preferences: search=${config.allowSearchBots ? "allow" : "block"}, user-request=${config.allowUserRequestBots ? "allow" : "block"}, training=${config.allowTrainingBots ? "allow" : "block"}`,
    "# =============================================================================",
    "",
  ];

  const groupedByPurpose: Record<CrawlerPurpose, DocumentedAiCrawlerSpec[]> = {
    search: DOCUMENTED_AI_CRAWLERS.filter((c) => c.purpose === "search"),
    user_request: DOCUMENTED_AI_CRAWLERS.filter((c) => c.purpose === "user_request"),
    training: DOCUMENTED_AI_CRAWLERS.filter((c) => c.purpose === "training"),
  };

  function resolvePolicy(spec: DocumentedAiCrawlerSpec): "allow" | "disallow" {
    const custom = config.overrides?.[spec.token];
    if (custom) return custom;
    if (spec.purpose === "search") return config.allowSearchBots ? "allow" : "disallow";
    if (spec.purpose === "user_request") {
      return config.allowUserRequestBots ? "allow" : "disallow";
    }
    return config.allowTrainingBots ? "allow" : "disallow";
  }

  for (const [purpose, specs] of Object.entries(groupedByPurpose) as Array<
    [CrawlerPurpose, DocumentedAiCrawlerSpec[]]
  >) {
    lines.push(`# --- ${purpose.replace("_", " ").toUpperCase()} BOTS & TOKENS ---`);
    for (const spec of specs) {
      const policy = resolvePolicy(spec);
      lines.push(`# ${spec.operator}: ${spec.description}`);
      if (spec.compliance !== "honors" && policy === "disallow") {
        lines.push(
          `# NOTE: ${spec.token} is documented as ${spec.compliance.replace("_", " ")} robots.txt; also configure WAF/IP rules if required.`
        );
      }
      lines.push(`User-agent: ${spec.token}`);
      if (policy === "disallow") {
        lines.push("Disallow: /");
      } else {
        lines.push("Allow: /");
        for (const p of config.sharedDisallowedPaths ?? []) {
          const clean = p.trim();
          if (clean)
            lines.push(`Disallow: ${clean.startsWith("/") ? clean : `/${clean}`}`);
        }
      }
      lines.push("");
    }
  }

  lines.push("# --- DEFAULT CRAWLER FALLBACK ---");
  lines.push("User-agent: *");
  lines.push("Allow: /");
  for (const p of config.sharedDisallowedPaths ?? []) {
    const clean = p.trim();
    if (clean) lines.push(`Disallow: ${clean.startsWith("/") ? clean : `/${clean}`}`);
  }

  if (config.sitemapUrl?.trim()) {
    lines.push("");
    lines.push(`Sitemap: ${config.sitemapUrl.trim()}`);
  }

  return lines.join("\n").trim() + "\n";
}
