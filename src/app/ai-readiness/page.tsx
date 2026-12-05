import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { AiReadinessClient } from "@/components/AiReadinessClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { buildAiReadinessReport } from "@/features/ai-readiness/analyzer";
import { probeLlmsTxtFiles } from "@/features/ai-readiness/probes";
import { fetchAndParseRobots } from "@/features/crawler/robots";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isAiReadinessEnabled } from "@/flags";
import {
  SAMPLE_LLMS_PROBE,
  SAMPLE_ORIGIN,
  SAMPLE_ROBOTS_TXT,
} from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "AI Search Readiness | WebInspect AI",
  description:
    "RFC 9309 crawler access matrix by purpose, meta robots / X-Robots-Tag controls, raw vs rendered HTML diff, structured data match, and experimental llms.txt inspection.",
};

async function AiReadinessContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [featureEnabled, ctx] = await Promise.all([
    isAiReadinessEnabled(),
    loadWorkspaceContext({ auditId, forceSample }),
  ]);

  let robotsTxtRaw = ctx.isSample
    ? SAMPLE_ROBOTS_TXT
    : (ctx.audit?.robots_txt_raw ?? null);
  let robotsTxtStatus = ctx.isSample ? 200 : (ctx.audit?.robots_txt_status ?? null);
  let llmsTxtProbe = ctx.isSample
    ? SAMPLE_LLMS_PROBE
    : (ctx.audit?.llms_txt_probe ?? null);

  // Backfill older live audits once via SSRF-guarded fetch if robots_txt_status was never stored
  if (!ctx.isSample && ctx.audit && robotsTxtRaw === null && robotsTxtStatus === null) {
    const origin = (() => {
      try {
        return new URL(ctx.audit.target_url).origin;
      } catch {
        return "";
      }
    })();

    if (origin) {
      const [robotsFallback, llmsFallback] = await Promise.all([
        fetchAndParseRobots(ctx.audit.target_url).catch(() => null),
        llmsTxtProbe === null
          ? probeLlmsTxtFiles(origin).catch(() => null)
          : Promise.resolve(llmsTxtProbe),
      ]);
      if (robotsFallback) {
        robotsTxtRaw = robotsFallback.rawText ?? null;
        robotsTxtStatus = robotsFallback.statusCode;
      }
      if (llmsFallback) {
        llmsTxtProbe = llmsFallback;
      }
    }
  }

  const report = buildAiReadinessReport({
    audit: ctx.audit
      ? {
          ...ctx.audit,
          robots_txt_raw: robotsTxtRaw,
          robots_txt_status: robotsTxtStatus,
          llms_txt_probe: llmsTxtProbe,
        }
      : {
          id: ctx.runSummary.id,
          target_url: ctx.isSample ? SAMPLE_ORIGIN : ctx.runSummary.targetUrl,
          robots_txt_raw: robotsTxtRaw,
          robots_txt_status: robotsTxtStatus,
          llms_txt_probe: llmsTxtProbe,
        },
    pages: ctx.pages,
  });

  return (
    <AiReadinessClient
      report={report}
      auditId={ctx.audit?.id ?? null}
      isSample={ctx.isSample}
      featureEnabled={featureEnabled}
    />
  );
}

export default function AiReadinessPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 16">
      <Suspense
        fallback={<LoadingState label="ANALYZING AI SEARCH READINESS" rows={6} />}
      >
        <AiReadinessContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
