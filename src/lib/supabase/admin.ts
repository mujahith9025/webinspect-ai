import { createClient } from "@supabase/supabase-js";
import { getSupabasePublicEnv, getSupabaseSecretKey } from "@/lib/env";

export function createSupabaseAdminClient() {
  const publicEnv = getSupabasePublicEnv();
  const secretKey = getSupabaseSecretKey();
  if (!publicEnv || !secretKey) {
    return null;
  }

  return createClient(publicEnv.url, secretKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}
