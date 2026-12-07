import { getProviderData } from "@flags-sdk/vercel";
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

export const GET = createFlagsDiscoveryEndpoint(async () => {
  try {
    return await getProviderData(FLAG_REGISTRY);
  } catch {
    const projectId =
      process.env.VERCEL_PROJECT_ID?.trim() || "prj_p1JXVdrXXaAR80j9trnKqiWYwkTK";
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
  }
});
