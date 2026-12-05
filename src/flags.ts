import { vercelAdapter } from "@flags-sdk/vercel";
import { flag } from "flags/next";

export const SCHEDULED_AUDITS_FLAG_KEY = "scheduled-audits-enabled" as const;
export const GITHUB_ISSUES_FLAG_KEY = "github-issues-enabled" as const;
export const SITE_STRUCTURE_MAP_FLAG_KEY = "site-structure-map-enabled" as const;
export const AI_READINESS_FLAG_KEY = "ai-readiness-enabled" as const;

const hasVercelFlagAuth = Boolean(
  process.env.FLAGS?.trim() || process.env.VERCEL_OIDC_TOKEN?.trim()
);

/**
 * Master kill switch for Phase 10 Scheduled Audits, Alert Rules,
 * Weekly Digests, and Outbound Channel Deliveries.
 */
export const scheduledAuditsEnabledFlag = flag<boolean>({
  key: SCHEDULED_AUDITS_FLAG_KEY,
  description:
    "Controls Phase 10 scheduled audits, alert evaluation, weekly digests, and notification deliveries.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, Record<string, never>>() }
    : {
        decide() {
          const override = process.env.SCHEDULED_AUDITS_ENABLED?.trim().toLowerCase();
          if (override === "false" || override === "0") {
            return false;
          }
          return true;
        },
      }),
});

/**
 * Safe evaluator usable across App Router pages, API routes, background queue workers,
 * and Vitest unit suites. Always checks the explicit runtime kill switch env override first.
 */
export async function isScheduledAuditsEnabled(): Promise<boolean> {
  const envOverride = process.env.SCHEDULED_AUDITS_ENABLED?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") {
    return false;
  }
  if (envOverride === "true" || envOverride === "1") {
    return true;
  }

  try {
    return Boolean(await scheduledAuditsEnabledFlag());
  } catch {
    return true;
  }
}

/**
 * Master kill switch for Phase 11 GitHub Issues Integration
 * (OAuth/App connect, repo mapping, issue export, and webhook sync).
 */
export const githubIssuesEnabledFlag = flag<boolean>({
  key: GITHUB_ISSUES_FLAG_KEY,
  description:
    "Controls Phase 11 GitHub repository mapping, issue export, and webhook status sync.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, Record<string, never>>() }
    : {
        decide() {
          const override = process.env.GITHUB_ISSUES_ENABLED?.trim().toLowerCase();
          if (override === "false" || override === "0") {
            return false;
          }
          return true;
        },
      }),
});

/**
 * Safe evaluator usable across App Router pages, API routes, background workers,
 * and Vitest unit suites. Always checks the explicit runtime kill switch env override first.
 */
export async function isGitHubIssuesEnabled(): Promise<boolean> {
  const envOverride = process.env.GITHUB_ISSUES_ENABLED?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") {
    return false;
  }
  if (envOverride === "true" || envOverride === "1") {
    return true;
  }

  try {
    return Boolean(await githubIssuesEnabledFlag());
  } catch {
    return true;
  }
}

/**
 * Master kill switch for Phase 12 Site Structure Map & Link Graph.
 */
export const siteStructureMapEnabledFlag = flag<boolean>({
  key: SITE_STRUCTURE_MAP_FLAG_KEY,
  description:
    "Controls Phase 12 Site Structure Map architectural blueprint, orphan analysis, comparison, and internal link suggestions.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, Record<string, never>>() }
    : {
        decide() {
          const override = process.env.SITE_STRUCTURE_MAP_ENABLED?.trim().toLowerCase();
          if (override === "false" || override === "0") {
            return false;
          }
          return true;
        },
      }),
});

/**
 * Safe evaluator usable across App Router pages, API routes, and Vitest suites.
 */
export async function isSiteStructureMapEnabled(): Promise<boolean> {
  const envOverride = process.env.SITE_STRUCTURE_MAP_ENABLED?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") {
    return false;
  }
  if (envOverride === "true" || envOverride === "1") {
    return true;
  }

  try {
    return Boolean(await siteStructureMapEnabledFlag());
  } catch {
    return true;
  }
}

/**
 * Master kill switch for Phase 13 AI Search Readiness analysis,
 * robots access matrix, raw vs rendered diff, and draft generator.
 */
export const aiReadinessEnabledFlag = flag<boolean>({
  key: AI_READINESS_FLAG_KEY,
  description:
    "Controls Phase 13 AI Search Readiness matrix, RFC 9309 simulator, and draft robots.txt workbench.",
  defaultValue: true,
  options: [
    { label: "Enabled", value: true },
    { label: "Disabled", value: false },
  ],
  ...(hasVercelFlagAuth
    ? { adapter: vercelAdapter<boolean, Record<string, never>>() }
    : {
        decide() {
          const override = process.env.AI_READINESS_ENABLED?.trim().toLowerCase();
          if (override === "false" || override === "0") {
            return false;
          }
          return true;
        },
      }),
});

/**
 * Safe evaluator usable across App Router pages, API routes, and Vitest suites.
 */
export async function isAiReadinessEnabled(): Promise<boolean> {
  const envOverride = process.env.AI_READINESS_ENABLED?.trim().toLowerCase();
  if (envOverride === "false" || envOverride === "0") {
    return false;
  }
  if (envOverride === "true" || envOverride === "1") {
    return true;
  }

  try {
    return Boolean(await aiReadinessEnabledFlag());
  } catch {
    return true;
  }
}
