import { getProviderData } from "@flags-sdk/vercel";
import { createFlagsDiscoveryEndpoint } from "flags/next";
import {
  aiReadinessEnabledFlag,
  askYourAuditEnabledFlag,
  githubIssuesEnabledFlag,
  scheduledAuditsEnabledFlag,
  siteStructureMapEnabledFlag,
  teamsPortfoliosEnabledFlag,
} from "../../../../flags";

export const GET = createFlagsDiscoveryEndpoint(async () => {
  return getProviderData({
    scheduledAuditsEnabledFlag,
    githubIssuesEnabledFlag,
    siteStructureMapEnabledFlag,
    aiReadinessEnabledFlag,
    askYourAuditEnabledFlag,
    teamsPortfoliosEnabledFlag,
  });
});
