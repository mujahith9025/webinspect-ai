import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface AuthenticatedUserSummary {
  id: string;
  email: string | null;
  fullName: string | null;
}

export async function getAuthenticatedUser(): Promise<AuthenticatedUserSummary | null> {
  const supabase = await createSupabaseServerClient();
  if (!supabase) {
    return null;
  }

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return null;
  }

  return {
    id: data.user.id,
    email: data.user.email ?? null,
    fullName:
      (typeof data.user.user_metadata?.full_name === "string" &&
        data.user.user_metadata.full_name) ||
      null,
  };
}
