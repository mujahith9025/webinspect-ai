import { createBrowserClient } from "@supabase/ssr";
import { getSupabasePublicEnv } from "@/lib/env";

export function createSupabaseBrowserClient() {
  const publicEnv = getSupabasePublicEnv();
  if (!publicEnv) {
    return null;
  }

  return createBrowserClient(publicEnv.url, publicEnv.publishableKey);
}
