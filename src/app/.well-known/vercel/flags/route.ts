import { getProviderData } from "@flags-sdk/vercel";
import { createFlagsDiscoveryEndpoint } from "flags/next";
import {
  githubIssuesEnabledFlag,
  scheduledAuditsEnabledFlag,
  siteStructureMapEnabledFlag,
} from "../../../../flags";

export const GET = createFlagsDiscoveryEndpoint(async () => {
  return getProviderData({
    scheduledAuditsEnabledFlag,
    githubIssuesEnabledFlag,
    siteStructureMapEnabledFlag,
  });
});
