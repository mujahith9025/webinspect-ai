import type { Metadata } from "next";
import { DesignShowcaseClient } from "@/components/DesignShowcaseClient";
import { LedgerShell } from "@/components/ledger/LedgerShell";

export const metadata: Metadata = {
  title: "Design System (/design) — WebInspect AI",
  description:
    "The Inspection Ledger tokens, core components, Site Core SVG, 1-500 square Page Field, and error/empty/loading/partial states.",
};

export default function DesignPage() {
  return (
    <LedgerShell sheetCode="SHEET DS">
      <DesignShowcaseClient />
    </LedgerShell>
  );
}
