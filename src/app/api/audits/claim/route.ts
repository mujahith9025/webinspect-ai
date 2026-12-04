import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getAuthenticatedUser } from "@/features/auth/session";
import { claimGuestDataForUser, GUEST_COOKIE_NAME } from "@/features/guest/quota";

export async function POST() {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      {
        error: "AUTH_REQUIRED",
        happened: "No active session was found to claim guest data.",
        nextAction: "Sign in on /sign-in and retry.",
      },
      { status: 401 }
    );
  }

  const cookieStore = await cookies();
  const guestCookie = cookieStore.get(GUEST_COOKIE_NAME)?.value;
  if (!guestCookie) {
    return NextResponse.json({ claimedAudits: 0 });
  }

  const result = await claimGuestDataForUser(user.id, guestCookie);
  const response = NextResponse.json(result);
  if (result.claimedAudits > 0) {
    response.cookies.delete(GUEST_COOKIE_NAME);
  }
  return response;
}
