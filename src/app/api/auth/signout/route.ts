import { NextResponse } from "next/server";
import { GUEST_COOKIE_NAME } from "@/features/guest/quota";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function POST() {
  const supabase = await createSupabaseServerClient();
  if (supabase) {
    await supabase.auth.signOut();
  }

  const response = NextResponse.json({ ok: true });
  response.cookies.delete(GUEST_COOKIE_NAME);
  return response;
}
