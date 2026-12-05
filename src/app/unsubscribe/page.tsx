import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { UnsubscribeClient } from "@/components/UnsubscribeClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";

export const metadata: Metadata = {
  title: "Unsubscribe | WebInspect AI",
  description:
    "Opt out of WebInspect AI scheduled alert or weekly digest notifications.",
};

async function UnsubscribeContent({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  await connection();
  const params = await searchParams;
  return <UnsubscribeClient token={params.token ?? null} />;
}

export default function UnsubscribePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  return (
    <LedgerShell sheetCode="OPT-OUT">
      <Suspense fallback={<LoadingState label="Verifying unsubscribe link..." />}>
        <UnsubscribeContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
