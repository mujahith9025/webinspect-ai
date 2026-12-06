import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandedDossierPreview } from "@/components/BrandedDossierPreview";
import { ClientPortalClient } from "@/components/ClientPortalClient";
import { LedgerWordmark, LoadingState } from "@/components/ledger/LedgerPrimitives";
import { generateGroundedExecutiveSummary } from "@/features/ai/explainer";
import { buildGroundedExecutiveInput } from "@/features/ai/store";
import { createSupabaseAuditStore } from "@/features/crawler/jobs";
import {
  buildDefaultBrandProfile,
  findVerifiedBrandingByDomain,
  getOrgBranding,
} from "@/features/reports/branding";
import {
  listReportInteractions,
  resolveActiveShareByToken,
} from "@/features/reports/shares";
import { loadReportProgressSummary } from "@/features/reports/progress";
import { hydrateWorkspaceFromAudit } from "@/features/workspace/loader";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Private Shared Report | WebInspect AI",
  description: "Private revocable Inspection Ledger client portal report.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
      "max-snippet": 0,
    },
  },
};

function RevokedOrExpiredNotice({
  reason,
}: {
  reason: "not_found" | "revoked" | "expired";
}) {
  const headline =
    reason === "revoked"
      ? "Share link revoked"
      : reason === "expired"
        ? "Share link expired"
        : "Private report unavailable";
  const detail =
    reason === "revoked"
      ? "Access to this inspection report was revoked by the report owner."
      : reason === "expired"
        ? "This expiring report link has passed its validity window."
        : "This private report URL does not exist or is no longer active.";

  return (
    <main className="min-h-screen bg-[var(--paper)] text-[var(--ink)] px-4 py-16">
      <div className="max-w-xl mx-auto border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-6 sm:p-8 space-y-5">
        <div className="flex items-center justify-between border-b pb-4">
          <LedgerWordmark />
          <span className="border border-[var(--signal)] px-2 py-0.5 font-mono-ledger text-[11px] uppercase text-[var(--signal)]">
            {reason.toUpperCase()}
          </span>
        </div>
        <div className="space-y-2">
          <h1 className="text-2xl font-semibold tracking-tight">{headline}</h1>
          <p className="text-sm text-[var(--ink-muted)] leading-relaxed">{detail}</p>
        </div>
        <div className="border-t pt-4 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>ROBOTS: NOINDEX, NOFOLLOW</span>
          <Link href="/" className="underline text-[var(--ink)]">
            Return to WebInspect AI
          </Link>
        </div>
      </div>
    </main>
  );
}

async function SharedReportContent({ params }: { params: Promise<{ token: string }> }) {
  await connection();
  const [{ token }, headerStore] = await Promise.all([params, headers()]);
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return <RevokedOrExpiredNotice reason="not_found" />;
  }

  const resolved = await resolveActiveShareByToken({ admin, rawToken: token });
  if (!resolved.ok) {
    return <RevokedOrExpiredNotice reason={resolved.reason} />;
  }

  // Enforce strict custom domain isolation if reached through an agency hostname
  const customDomainHost = headerStore.get("x-webinspect-custom-domain");
  if (customDomainHost) {
    const domainBrand = await findVerifiedBrandingByDomain(admin, customDomainHost);
    if (!domainBrand || domainBrand.orgId !== resolved.share.orgId) {
      return <RevokedOrExpiredNotice reason="not_found" />;
    }
  }

  const store = createSupabaseAuditStore(admin);
  const audit = await store.getAudit(resolved.share.auditId);
  if (!audit) {
    return <RevokedOrExpiredNotice reason="not_found" />;
  }

  const [workspace, liveBranding, interactions] = await Promise.all([
    hydrateWorkspaceFromAudit(store, audit),
    resolved.share.orgId
      ? getOrgBranding(admin, resolved.share.orgId)
      : Promise.resolve(null),
    listReportInteractions(admin, resolved.share.id),
  ]);

  const branding =
    resolved.share.brandingSnapshot ??
    liveBranding ??
    buildDefaultBrandProfile(resolved.share.orgId);

  let executiveSummary = null;
  if (resolved.share.includeAi) {
    try {
      const execInput = buildGroundedExecutiveInput({
        audit,
        runSummary: workspace.runSummary,
      });
      const res = await generateGroundedExecutiveSummary({
        input: execInput,
        userId: null,
        guestTokenHash: null,
      });
      executiveSummary = res.data;
    } catch {
      executiveSummary = null;
    }
  }

  const comparisonSummary =
    resolved.share.template === "progress"
      ? await loadReportProgressSummary({
          store,
          currentAudit: audit,
          currentScores: workspace.scores,
          currentPages: workspace.pages,
          currentFindings: workspace.rawFindings,
          baselineCandidate: workspace.previousAudit,
          availableAudits: workspace.availableAudits,
        })
      : null;

  const openRuleIds = Array.from(
    new Set(
      workspace.runSummary.findings
        .filter((f) => f.status !== "fixed" && f.status !== "ignored")
        .map((f) => f.ruleId)
    )
  ).slice(0, 30);

  return (
    <main className="min-h-screen bg-[var(--paper)] text-[var(--ink)] px-4 sm:px-8 py-8">
      <div className="max-w-5xl mx-auto space-y-8">
        <header className="border-2 border-[var(--ink)] bg-[var(--paper-elevated)] p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b pb-4">
            <LedgerWordmark />
            <div className="flex flex-wrap items-center gap-2 font-mono-ledger text-[11px] uppercase">
              <span className="border px-2 py-0.5 bg-[var(--paper)]">
                PRIVATE SHARED DOSSIER
              </span>
              <span className="border border-[var(--signal)] px-2 py-0.5 text-[var(--signal)]">
                NOINDEX · EXPIRES {resolved.share.expiresAt.slice(0, 10)}
              </span>
            </div>
          </div>

          <div className="space-y-1">
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              {resolved.share.label}
            </p>
            <h1 className="font-mono-ledger text-2xl sm:text-3xl font-semibold break-all">
              {workspace.runSummary.targetUrl}
            </h1>
            <p className="text-xs font-mono-ledger text-[var(--ink-muted)]">
              Scoring: {audit.scoring_version} · Lighthouse: {audit.lighthouse_version}{" "}
              · Crawled {audit.pages_crawled}/{audit.max_pages} pages
            </p>
          </div>
        </header>

        <BrandedDossierPreview
          branding={branding}
          template={resolved.share.template}
          sections={resolved.share.sections}
          audit={audit}
          run={workspace.runSummary}
          performanceMetrics={workspace.performanceMetrics}
          executiveSummary={executiveSummary}
          comparisonSummary={comparisonSummary}
          shareToken={token}
          expiresAtLabel={resolved.share.expiresAt.slice(0, 10)}
        />

        <ClientPortalClient
          token={token}
          accentHex={branding.accentHex}
          initialComments={interactions.comments}
          initialAcknowledgements={interactions.acknowledgements}
          availableRuleIds={openRuleIds}
        />

        <footer className="border-t pt-4 flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-xs text-[var(--ink-muted)]">
          <span>
            {branding.agencyName.toUpperCase()} · READ-ONLY PRIVATE REPORT · REVOCABLE
            BY OWNER
          </span>
          <span>NOINDEX · UNMEASURED RULES NEVER REPORT AS PASSED</span>
        </footer>
      </div>
    </main>
  );
}

export default function SharedWebReportPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="max-w-4xl mx-auto px-4 py-16">
          <LoadingState label="VERIFYING PRIVATE REPORT TOKEN" rows={4} />
        </div>
      }
    >
      <SharedReportContent params={params} />
    </Suspense>
  );
}
