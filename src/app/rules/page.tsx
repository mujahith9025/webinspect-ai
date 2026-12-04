import type { Metadata } from "next";
import { Suspense } from "react";
import { RuleLibraryClient } from "@/components/RuleLibraryClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";

export const metadata: Metadata = {
  title: "Rule Library | WebInspect AI",
  description:
    "Plain-language reference for all deterministic SEO, Broken Links, Images, Content, WCAG 2.2 AA Accessibility, and Security Hygiene rules.",
};

export default function RuleLibraryPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-8">
          <LoadingState label="LOADING RULE LIBRARY" rows={4} />
        </div>
      }
    >
      <LedgerShell sheetCode="SHEET 05">
        <RuleLibraryClient />
      </LedgerShell>
    </Suspense>
  );
}
