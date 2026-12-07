import { createFlagsDiscoveryEndpoint } from "flags/next";
import {
  aiReadinessEnabledFlag,
  askYourAuditEnabledFlag,
  brandedReportingEnabledFlag,
  githubIssuesEnabledFlag,
  mlPredictionsEnabledFlag,
  scheduledAuditsEnabledFlag,
  siteStructureMapEnabledFlag,
  teamsPortfoliosEnabledFlag,
} from "../../../../flags";

const FLAG_REGISTRY = {
  scheduledAuditsEnabledFlag,
  githubIssuesEnabledFlag,
  siteStructureMapEnabledFlag,
  aiReadinessEnabledFlag,
  askYourAuditEnabledFlag,
  teamsPortfoliosEnabledFlag,
  brandedReportingEnabledFlag,
  mlPredictionsEnabledFlag,
};

function resolveVercelProjectId(): string {
  const configuredId = process.env.VERCEL_PROJECT_ID?.trim();
  if (configuredId) return configuredId;

  const payload = process.env.VERCEL_OIDC_TOKEN?.split(".")[1];
  if (payload) {
    try {
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
        project_id?: unknown;
      };
      if (typeof parsed.project_id === "string" && parsed.project_id.trim()) {
        return parsed.project_id.trim();
      }
    } catch {
      // Fall back to canonical project ID below when OIDC claim cannot be parsed.
    }
  }

  return "prj_p1JXVdrXXaAR80j9trnKqiWYwkTK";
}

export const GET = createFlagsDiscoveryEndpoint(async () => {
  // Emit definitions directly without calling getProviderData(), which probes
  // @vercel/flags-definitions via BundledSource.getRaw() and throws FallbackNotFoundError.
  const projectId = resolveVercelProjectId();
  const definitions = Object.fromEntries(
    Object.values(FLAG_REGISTRY).map((item) => [
      item.key,
      {
        options: item.options,
        origin: {
          provider: "vercel",
          projectId,
        },
        description: item.description,
        defaultValue: item.defaultValue,
        declaredInCode: true,
      },
    ])
  );
  return { definitions, hints: [] };
});
