import { vercelAdapter } from "@flags-sdk/vercel";
import { dedupe, flag } from "flags/next";
import { getAuthenticatedUser } from "@/features/auth/session";

export const SCHEDULED_AUDITS_FLAG_KEY = "scheduled-audits-enabled" as const;
export const GITHUB_ISSUES_FLAG_KEY = "github-issues-enabled" as const;
export const SITE_STRUCTURE_MAP_FLAG_KEY = "site-structure-map-enabled" as const;
export const AI_READINESS_FLAG_KEY = "ai-readiness-enabled" as const;
export const ASK_YOUR_AUDIT_FLAG_KEY = "ask-your-audit-enabled" as const;
export const TEAMS_PORTFOLIOS_FLAG_KEY = "teams-portfolios-enabled" as const;
export const BRANDED_REPORTING_FLAG_KEY = "branded-reporting-enabled" as const;
export const ML_PREDICTIONS_FLAG_KEY = "ml-predictions-enabled" as const;

export type V2RolloutStage = "off" | "owner" | "test_users" | "everyone";

export interface WebInspectEntities {
  user?: {
    id: string;
    name?: string;
    email?: string;
  };
}

export interface FlagEvaluationContext {
  userId?: string | null;
  email?: string | null;
}

const DEFAULT_OWNER_EMAIL = "faisulmujahith2005@gmail.com";

const hasVercelFlagAuth = Boolean(
  process.env.FLAGS?.trim() ||
  process.env.VERCEL_OIDC_TOKEN?.trim() ||
  process.env.VERCEL === "1" ||
  process.env.VERCEL_ENV
);

/**
 * Resolves the signed-in user once per request for Vercel Flags targeting
 * rules (`user.id`, `user.name`, `user.email`). Safely returns `{ user: undefined }`
 * outside an App Router HTTP request (e.g., queue workers or unit tests).
 */
export const identifyWebInspectUser = dedupe(async (): Promise<WebInspectEntities> => {
  try {
    const user = await getAuthenticatedUser();
    if (!user) return {};
    const email = user.email?.toLowerCase();
    return {
      user: {
        id: user.id,
        name: email ?? user.id,
        email,
      },
    };
  } catch {
    return {};
  }
});

function parseEmailAllowlist(raw: string | undefined, fallback: string[]): Set<string> {
  if (!raw?.trim()) {
    return new Set(fallback.map((e) => e.toLowerCase()));
  }
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
}

/**
 * Evaluates optional environment-based staged rollout overrides:
 * `V2_ROLLOUT_STAGE=off | owner | test_users | everyone`
 * Returns `boolean` when an explicit stage override applies, or `null` to defer to adapter/default.
 */
export function evaluateStageRolloutOverride(
  entities?: WebInspectEntities
): boolean | null {
  const stage = process.env.V2_ROLLOUT_STAGE?.trim().toLowerCase() as
    V2RolloutStage | undefined;
  if (!stage) return null;
  if (stage === "everyone") return true;
  if (stage === "off") return false;

  const email = entities?.user?.email?.trim().toLowerCase();
  const ownerEmails = parseEmailAllowlist(process.env.V2_OWNER_EMAILS, [
    DEFAULT_OWNER_EMAIL,
  ]);
  if (stage === "owner") {
    return Boolean(email && ownerEmails.has(email));
  }
  if (stage === "test_users") {
    const testerEmails = parseEmailAllowlist(process.env.V2_TEST_USER_EMAILS, []);
    return Boolean(email && (ownerEmails.has(email) || testerEmails.has(email)));
  }
  return null;
}

function buildFallbackDecider(envVarName: string, defaultResult = true) {
  return ({ entities }: { entities?: WebInspectEntities }) => {
    const override = process.env[envVarName]?.trim().toLowerCase();
    if (override === "false" || override === "0") return false;
    if (override === "true" || override === "1") return true;

    if (!defaultResult) return false;

    const stageMatch = evaluateStageRolloutOverride(entities);
    if (stageMatch !== null) return stageMatch;
    return true;
  };
}

/**
 * Master kill switch & staged rollout flag for Phase 10 Scheduled Audits,
 * Alert Rules, Weekly Digests, and Outbound Channel Deliveries.
 */
export const scheduledAuditsEnabledFlag = flag<boolean, WebInspectEntities>({
  key: SCHEDULED_AUDITS_FLAG_KEY,
  description:
    "Controls Phase 10 scheduled audits, alert evaluation, weekly digests, and notification deliveries.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("SCHEDULED_AUDITS_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Phase 11 GitHub Issues Integration.
 */
export const githubIssuesEnabledFlag = flag<boolean, WebInspectEntities>({
  key: GITHUB_ISSUES_FLAG_KEY,
  description:
    "Controls Phase 11 GitHub repository mapping, issue export, and webhook status sync.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("GITHUB_ISSUES_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Phase 12 Site Structure Map & Link Graph.
 */
export const siteStructureMapEnabledFlag = flag<boolean, WebInspectEntities>({
  key: SITE_STRUCTURE_MAP_FLAG_KEY,
  description:
    "Controls Phase 12 Site Structure Map architectural blueprint, orphan analysis, comparison, and internal link suggestions.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("SITE_STRUCTURE_MAP_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Phase 13 AI Search Readiness.
 */
export const aiReadinessEnabledFlag = flag<boolean, WebInspectEntities>({
  key: AI_READINESS_FLAG_KEY,
  description:
    "Controls Phase 13 AI Search Readiness matrix, RFC 9309 simulator, and draft robots.txt workbench.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("AI_READINESS_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Version 3 Phase 15 Ask Your Audit.
 */
export const askYourAuditEnabledFlag = flag<boolean, WebInspectEntities>({
  key: ASK_YOUR_AUDIT_FLAG_KEY,
  description:
    "Controls Phase 15 Ask Your Audit enquiry sheet, read-only typed tools, saved enquiries, action drafts, and team chat /ask access.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("ASK_YOUR_AUDIT_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Version 3 Phase 16 Teams & Client Portfolios.
 */
export const teamsPortfoliosEnabledFlag = flag<boolean, WebInspectEntities>({
  key: TEAMS_PORTFOLIOS_FLAG_KEY,
  description:
    "Controls Phase 16 organizations, invitations, RBAC roles, client folders, portfolio register, tasks, quotas, and multi-tenant RLS.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("TEAMS_PORTFOLIOS_ENABLED") }),
});

/**
 * Master kill switch & staged rollout flag for Version 3 Phase 17 Branded Reporting.
 */
export const brandedReportingEnabledFlag = flag<boolean, WebInspectEntities>({
  key: BRANDED_REPORTING_FLAG_KEY,
  description:
    "Controls Phase 17 agency brand kits, WCAG contrast validation, branded PDF/web templates, section builder, scheduled approval queue, custom domains, and client portal interactions.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("BRANDED_REPORTING_ENABLED") }),
});

/**
 * Master kill switch for Phase 18 ML predictions.
 * Locked OFF until Data Gate minimums & held-out baseline comparisons pass.
 */
export const mlPredictionsEnabledFlag = flag<boolean, WebInspectEntities>({
  key: ML_PREDICTIONS_FLAG_KEY,
  description:
    "Controls Phase 18 ML predictions (anomaly detection, content clustering, feedback priority tuning). Locked OFF until Data Gate minimums & baseline checks pass.",
  defaultValue: false,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  identify: identifyWebInspectUser,
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, WebInspectEntities>() }
    : { decide: buildFallbackDecider("ML_PREDICTIONS_ENABLED", false) }),
});

async function evaluateTargetedFlag(
  flagDef: typeof scheduledAuditsEnabledFlag,
  envVarName: string,
  context?: FlagEvaluationContext
): Promise<boolean> {
  const envOverride = process.env[envVarName]?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") {
    return false;
  }
  if (envOverride === "true" || envOverride === "1") {
    return true;
  }

  let entities: WebInspectEntities | undefined;
  if (context !== undefined) {
    const email = context.email?.trim().toLowerCase() || undefined;
    entities =
      context.userId || email
        ? {
            user: {
              id: context.userId || email || "",
              name: email ?? context.userId ?? undefined,
              email,
            },
          }
        : {};
  } else {
    try {
      entities = await identifyWebInspectUser();
    } catch {
      entities = {};
    }
  }

  const stageOverride = evaluateStageRolloutOverride(entities);
  if (stageOverride !== null) {
    return stageOverride;
  }

  try {
    if (entities?.user) {
      return Boolean(await flagDef.run({ identify: entities }));
    }
    return Boolean(await flagDef());
  } catch {
    return true;
  }
}

export async function isScheduledAuditsEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    scheduledAuditsEnabledFlag,
    "SCHEDULED_AUDITS_ENABLED",
    context
  );
}

export async function isGitHubIssuesEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    githubIssuesEnabledFlag,
    "GITHUB_ISSUES_ENABLED",
    context
  );
}

export async function isSiteStructureMapEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    siteStructureMapEnabledFlag,
    "SITE_STRUCTURE_MAP_ENABLED",
    context
  );
}

export async function isAiReadinessEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(aiReadinessEnabledFlag, "AI_READINESS_ENABLED", context);
}

export async function isAskYourAuditEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    askYourAuditEnabledFlag,
    "ASK_YOUR_AUDIT_ENABLED",
    context
  );
}

export async function isTeamsPortfoliosEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    teamsPortfoliosEnabledFlag,
    "TEAMS_PORTFOLIOS_ENABLED",
    context
  );
}

export async function isBrandedReportingEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  return evaluateTargetedFlag(
    brandedReportingEnabledFlag,
    "BRANDED_REPORTING_ENABLED",
    context
  );
}

export async function isMlPredictionsEnabled(
  context?: FlagEvaluationContext
): Promise<boolean> {
  const envOverride = process.env.ML_PREDICTIONS_ENABLED?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") return false;
  if (envOverride === "true" || envOverride === "1") return true;

  try {
    if (context?.userId || context?.email) {
      return Boolean(
        await mlPredictionsEnabledFlag.run({
          identify: {
            user: {
              id: context.userId || context.email || "",
              name: context.email ?? context.userId ?? undefined,
              email: context.email?.trim().toLowerCase() || undefined,
            },
          },
        })
      );
    }
    return Boolean(await mlPredictionsEnabledFlag());
  } catch {
    return false;
  }
}

export interface V2FlagStates {
  scheduledAudits: boolean;
  githubIssues: boolean;
  siteStructureMap: boolean;
  aiReadiness: boolean;
}

export async function getAllV2FlagStates(
  context?: FlagEvaluationContext
): Promise<V2FlagStates> {
  const [scheduledAudits, githubIssues, siteStructureMap, aiReadiness] =
    await Promise.all([
      isScheduledAuditsEnabled(context),
      isGitHubIssuesEnabled(context),
      isSiteStructureMapEnabled(context),
      isAiReadinessEnabled(context),
    ]);
  return {
    scheduledAudits,
    githubIssues,
    siteStructureMap,
    aiReadiness,
  };
}

export interface V3FlagStates {
  askYourAudit: boolean;
  teamsPortfolios: boolean;
  brandedReporting: boolean;
  mlPredictions: boolean;
}

export async function getAllV3FlagStates(
  context?: FlagEvaluationContext
): Promise<V3FlagStates> {
  const [askYourAudit, teamsPortfolios, brandedReporting, mlPredictions] =
    await Promise.all([
      isAskYourAuditEnabled(context),
      isTeamsPortfoliosEnabled(context),
      isBrandedReportingEnabled(context),
      isMlPredictionsEnabled(context),
    ]);
  return {
    askYourAudit,
    teamsPortfolios,
    brandedReporting,
    mlPredictions,
  };
}
