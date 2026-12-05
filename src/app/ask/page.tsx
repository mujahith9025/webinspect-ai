import type { Metadata } from "next";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { Suspense } from "react";
import {
  AskAuditSheetClient,
  type AskAuditOption,
} from "@/components/AskAuditSheetClient";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { askYourAudit } from "@/features/ai/ask-agent";
import {
  buildSampleAskSnapshot,
  listAuditEnquiries,
  type PersistedAuditEnquiryRow,
} from "@/features/ai/ask-store";
import { getAuthenticatedUser } from "@/features/auth/session";
import { GUEST_COOKIE_NAME, verifyGuestTokenCookie } from "@/features/guest/quota";
import { loadWorkspaceContext } from "@/features/workspace/loader";
import { isAskYourAuditEnabled } from "@/flags";
import { SAMPLE_INSPECTION_RUN } from "@/lib/sample-report";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = {
  title: "Ask Your Audit | WebInspect AI",
  description:
    "Structured enquiry sheet powered by fixed read-only audit tools, Row Level Security, margin evidence citations, saved enquiries, and user-confirmed action drafts.",
};

async function AskContent({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await connection();
  const sp = await searchParams;
  const auditId = typeof sp.auditId === "string" ? sp.auditId : null;
  const forceSample = sp.sample === "1";

  const [featureEnabled, ctx, user, cookieStore] = await Promise.all([
    isAskYourAuditEnabled(),
    loadWorkspaceContext({ auditId, forceSample }),
    getAuthenticatedUser(),
    cookies(),
  ]);

  const verifiedGuest = verifyGuestTokenCookie(
    cookieStore.get(GUEST_COOKIE_NAME)?.value
  );

  const activeAuditId = ctx.audit?.id ?? SAMPLE_INSPECTION_RUN.id;
  const availableAudits: AskAuditOption[] =
    !ctx.isSample && ctx.availableAudits.length > 0
      ? ctx.availableAudits.map((a) => ({
          id: a.id,
          targetUrl: a.target_url,
          overallScore: a.overall_score,
          createdAt: a.created_at,
        }))
      : [
          {
            id: SAMPLE_INSPECTION_RUN.id,
            targetUrl: SAMPLE_INSPECTION_RUN.targetUrl,
            overallScore: SAMPLE_INSPECTION_RUN.overallScore,
            createdAt: SAMPLE_INSPECTION_RUN.completedAt ?? "2026-12-04T06:00:08.000Z",
          },
        ];

  let initialHistory: PersistedAuditEnquiryRow[] = [];
  if (!ctx.isSample && ctx.audit && (user || verifiedGuest)) {
    const rlsClient = user ? await createSupabaseServerClient() : null;
    const admin = createSupabaseAdminClient();
    const dbClient = user && rlsClient ? rlsClient : admin;
    if (dbClient) {
      initialHistory = await listAuditEnquiries({
        client: dbClient,
        auditId: ctx.audit.id,
        userId: user?.id ?? null,
        guestTokenHash: verifiedGuest?.tokenHash ?? null,
      }).catch(() => []);
    }
  }

  const initialResult =
    initialHistory.length === 0 && featureEnabled
      ? await askYourAudit({
          question: "What should we fix first?",
          preferDeterministic: true,
          toolsContext: {
            auditId: activeAuditId,
            compareAuditId: ctx.previousAudit?.id ?? null,
            userId: user?.id ?? null,
            guestTokenHash: verifiedGuest?.tokenHash ?? null,
            snapshot: ctx.isSample
              ? buildSampleAskSnapshot()
              : ctx.audit
                ? {
                    audit: {
                      id: ctx.audit.id,
                      targetUrl: ctx.audit.target_url,
                      overallScore: ctx.audit.overall_score,
                      scoringVersion: ctx.audit.scoring_version,
                      siteBlockerReason: ctx.audit.site_blocker_reason ?? null,
                      previousAuditId: ctx.previousAudit?.id ?? null,
                      previousOverallScore: ctx.previousAudit?.overall_score ?? null,
                      createdAt: ctx.audit.created_at,
                      ownerUserId: ctx.audit.user_id,
                      ownerGuestTokenHash: ctx.audit.guest_token_hash,
                    },
                    pages: ctx.pages,
                    findings: ctx.rawFindings,
                    scores: ctx.scores,
                    performanceMetrics: ctx.performanceMetrics,
                    comparisonAudit: ctx.previousAudit
                      ? {
                          id: ctx.previousAudit.id,
                          targetUrl: ctx.previousAudit.target_url,
                          overallScore: ctx.previousAudit.overall_score,
                          scoringVersion: ctx.previousAudit.scoring_version,
                          siteBlockerReason:
                            ctx.previousAudit.site_blocker_reason ?? null,
                          previousAuditId: null,
                          previousOverallScore: null,
                          createdAt: ctx.previousAudit.created_at,
                          ownerUserId: ctx.previousAudit.user_id,
                          ownerGuestTokenHash: ctx.previousAudit.guest_token_hash,
                        }
                      : null,
                    comparisonScores: ctx.previousScores,
                  }
                : buildSampleAskSnapshot(),
          },
        }).catch(() => null)
      : null;

  return (
    <AskAuditSheetClient
      initialAuditId={activeAuditId}
      initialCompareAuditId={ctx.previousAudit?.id ?? null}
      availableAudits={availableAudits}
      initialHistory={initialHistory}
      initialResult={initialResult}
      isSample={ctx.isSample}
      featureEnabled={featureEnabled}
    />
  );
}

export default function AskPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <LedgerShell sheetCode="SHEET 17">
      <Suspense fallback={<LoadingState label="OPENING ENQUIRY SHEET" rows={6} />}>
        <AskContent searchParams={searchParams} />
      </Suspense>
    </LedgerShell>
  );
}
