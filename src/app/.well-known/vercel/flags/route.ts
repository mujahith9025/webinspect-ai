import { getProviderData } from "@flags-sdk/vercel";
import { createFlagsDiscoveryEndpoint } from "flags/next";
import { scheduledAuditsEnabledFlag } from "../../../../flags";

export const GET = createFlagsDiscoveryEndpoint(async () => {
  return getProviderData({ scheduledAuditsEnabledFlag });
});
