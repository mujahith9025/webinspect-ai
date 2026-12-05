import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PageDetailClient } from "@/components/PageDetailClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { pagePathToSlug } from "@/lib/page-slug";
import { SAMPLE_PAGES } from "@/lib/sample-report";

export const metadata: Metadata = {
  title: "Page Detail | WebInspect AI",
  description:
    "Single-page inspection sheet with SERP preview, social preview, heading tree, link and image tables, screenshot, and findings.",
};

export function generateStaticParams() {
  return SAMPLE_PAGES.map((page) => ({ slug: pagePathToSlug(page.path) }));
}

async function PageDetailContent({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [{ slug }, sp] = await Promise.all([params, searchParams]);
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const ctx = await loadWorkspaceContext({ auditId, forceSample });
  const targetSlug = decodeURIComponent(slug).toLowerCase();

  let pageRow = ctx.pages.find(
    (p) =>
      pagePathToSlug(p.path).toLowerCase() === targetSlug ||
      p.id.toLowerCase() === targetSlug
  );

  // If authenticated user visits sample slug like /pages/checkout without matching route on their audit
  let usedSample = ctx.isSample;
  if (!pageRow && !auditId) {
    const sampleCtx = await loadWorkspaceContext({ forceSample: true });
    pageRow = sampleCtx.pages.find(
      (p) => pagePathToSlug(p.path).toLowerCase() === targetSlug
    );
    if (pageRow) {
      usedSample = true;
      const pageFindings = sampleCtx.findings.filter((f) => f.pageUrl === pageRow!.url);
      return (
        <PageDetailClient
          page={pageRow}
          findings={pageFindings}
          links={[]}
          images={[]}
          auditId={null}
          isSample={true}
        />
      );
    }
  }

  if (!pageRow) {
    notFound();
  }

  const pageFindings = ctx.findings.filter((f) => f.pageUrl === pageRow!.url);
  const pageLinks = ctx.links.filter(
    (l) => l.page_id === pageRow!.id || l.source_url === pageRow!.url
  );
  const pageImages = ctx.images.filter((img) => img.page_id === pageRow!.id);

  return (
    <PageDetailClient
      page={pageRow}
      findings={pageFindings}
      links={pageLinks}
      images={pageImages}
      auditId={usedSample ? null : (ctx.audit?.id ?? null)}
      isSample={usedSample}
    />
  );
}

export default function PageDetailRoute({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 05">
      <Suspense fallback={<LoadingState label="LOADING PAGE DETAIL SHEET" rows={5} />}>
        <PageDetailContent params={params} searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
