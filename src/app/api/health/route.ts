import { connection, NextResponse } from "next/server";
import { getSystemHealthSnapshot } from "@/lib/env";

export async function GET() {
  await connection();

  const snapshot = getSystemHealthSnapshot();

  return NextResponse.json(snapshot, {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
