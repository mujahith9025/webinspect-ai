import type { Metadata } from "next";
import { Suspense } from "react";
import { SiteStructureMapClient } from "@/components/SiteStructureMapClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import {
  buildSiteStructureGraph,
  compareSiteStructures,
  type SiteStructureDiff,
} from "@/features/structure/graph";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isSiteStructureMapEnabled } from "@/flags";
import { SAMPLE_ORIGIN, SAMPLE_SITEMAP_URLS } from "@/lib/sample-report";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Site Structure Map | WebInspect AI",
  description:
    "Architectural depth plan, canonical/redirect link graph, orphan detection, overlays, and internal linking suggestions.",
};

async function StructureContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const compareId = typeof sp.compareId === "string" ? sp.compareId : null;
  const forceSample = sp.sample === "1";

  const [featureEnabled, ctx] = await Promise.all([
    isSiteStructureMapEnabled(),
    loadWorkspaceContext({ auditId, forceSample }),
  ]);

  let checkpointSitemapUrls: string[] = [];
  if (ctx.audit) {
    if (Array.isArray(ctx.audit.sitemap_urls) && ctx.audit.sitemap_urls.length > 0) {
      checkpointSitemapUrls = ctx.audit.sitemap_urls;
    } else {
      const admin = createSupabaseAdminClient();
      if (admin) {
        const store = createSupabaseAuditStore(admin);
        const job = await store.getJob(ctx.audit.id);
        if (Array.isArray(job?.checkpoint?.sitemapUrls)) {
          checkpointSitemapUrls = job.checkpoint.sitemapUrls;
        }
      }
    }
  } else if (ctx.isSample) {
    checkpointSitemapUrls = SAMPLE_SITEMAP_URLS;
  }

  const targetAuditRecord = ctx.audit ?? {
    id: ctx.runSummary.id,
    target_url: ctx.isSample ? SAMPLE_ORIGIN : ctx.runSummary.targetUrl,
    status: "done" as const,
    max_pages: 50,
    pages_crawled: ctx.pages.length,
    pages_discovered: ctx.pages.length,
    sitemap_urls: checkpointSitemapUrls,
  };

  const currentGraph = buildSiteStructureGraph({
    audit: targetAuditRecord,
    pages: ctx.pages,
    links: ctx.links,
    findings: ctx.rawFindings,
    sitemapUrls: checkpointSitemapUrls,
  });

  let diff: SiteStructureDiff | null = null;
  let effectiveBaselineId: string | null = compareId;

  if (compareId && ctx.audit && compareId !== ctx.audit.id) {
    const baselineAudit = ctx.availableAudits.find((a) => a.id === compareId);
    const admin = createSupabaseAdminClient();
    if (baselineAudit && admin) {
      const store = createSupabaseAuditStore(admin);
      const [basePages, baseLinks, baseFindings, baseJob] = await Promise.all([
        store.listPages(baselineAudit.id),
        store.listLinks ? store.listLinks(baselineAudit.id) : Promise.resolve([]),
        store.listFindings ? store.listFindings(baselineAudit.id) : Promise.resolve([]),
        store.getJob(baselineAudit.id),
      ]);

      const baseGraph = buildSiteStructureGraph({
        audit: baselineAudit,
        pages: basePages,
        links: baseLinks,
        findings: baseFindings,
        sitemapUrls:
          baselineAudit.sitemap_urls && baselineAudit.sitemap_urls.length > 0
            ? baselineAudit.sitemap_urls
            : (baseJob?.checkpoint?.sitemapUrls ?? []),
      });
      diff = compareSiteStructures(baseGraph, currentGraph);
    } else {
      effectiveBaselineId = null;
    }
  }

  return (
    <SiteStructureMapClient
      graph={currentGraph}
      diff={diff}
      availableAudits={ctx.availableAudits.filter(
        (a) => a.status === "done" || a.status === "partial"
      )}
      selectedAuditId={ctx.audit?.id ?? null}
      baselineAuditId={effectiveBaselineId}
      isSample={ctx.isSample}
      featureEnabled={featureEnabled}
    />
  );
}

export default function StructurePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 15">
      <Suspense
        fallback={<LoadingState label="BUILDING ARCHITECTURAL SITE PLAN" rows={6} />}
      >
        <StructureContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
