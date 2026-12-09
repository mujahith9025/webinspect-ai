import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { MlConsentAndDataGatePanel } from "@/components/MlConsentAndDataGatePanel";
import { SettingsClient } from "@/components/SettingsClient";
import { SystemReadinessTable } from "@/components/SystemReadinessTable";
import { LedgerShell } from "@/components/ledger/LedgerShell";
import { LoadingState } from "@/components/ledger/LedgerPrimitives";
import { getAuthenticatedUser } from "@/features/auth/session";
import { getMlReadinessOverview } from "@/features/ml/collection";
import {
  ML_FEATURE_THRESHOLDS,
  type MlDataReadinessSnapshot,
  type MlModelKey,
} from "@/features/ml/constants";
import { isGitHubIssuesEnabled } from "@/flags";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Settings | WebInspect AI",
  description:
    "Ledger theme controls, account deletion, crawl guardrails, and live server integration readiness.",
};

async function SettingsAccountSection() {
  const [user, githubIssuesEnabled] = await Promise.all([
    getAuthenticatedUser(),
    isGitHubIssuesEnabled(),
  ]);
  return (
    <SettingsClient
      signedInEmail={user?.email ?? null}
      githubIssuesEnabled={githubIssuesEnabled}
    />
  );
}

async function MlDataGateSection() {
  const user = await getAuthenticatedUser();
  const admin = createSupabaseAdminClient();
  let overview: MlDataReadinessSnapshot;

  if (admin) {
    overview = await getMlReadinessOverview(admin, user?.id ?? null);
  } else {
    const keys = Object.keys(ML_FEATURE_THRESHOLDS) as MlModelKey[];
    overview = {
      flagEnabled: false,
      dataGatePassed: false,
      datasetVersion: "ds-v1.0.0",
      schemaHash: "e3b0c44298fc1c149afbf4c8996fb924",
      consent: {
        optedIn: false,
        consentVersion: "ml-consent-v1",
        consentedAt: null,
        optedOutAt: null,
        purgedAt: null,
        userSampleCount: 0,
      },
      biasReport: {
        optedInUsersCount: 0,
        realHostsCount: 0,
        excludedSyntheticSamplesCount: 0,
        cwvMeasuredAuditSamplesCount: 0,
        cwvCoverageRatio: 0,
        feedbackPositiveCount: 0,
        feedbackNegativeCount: 0,
      },
      features: keys.map((k) => ({
        modelKey: k,
        label: ML_FEATURE_THRESHOLDS[k].label,
        sampleKind: ML_FEATURE_THRESHOLDS[k].sampleKind,
        currentRealHosts: 0,
        minRealHosts: ML_FEATURE_THRESHOLDS[k].minRealHosts,
        currentSamples: 0,
        minSamples: ML_FEATURE_THRESHOLDS[k].minSamples,
        currentCwvMeasuredSamples: 0,
        excludedSyntheticSamples: 0,
        gateMet: false,
        percentComplete: 0,
        baselineName: ML_FEATURE_THRESHOLDS[k].baselineName,
        agreedMetricName: ML_FEATURE_THRESHOLDS[k].agreedMetricName,
      })),
      models: keys.map((k) => ({
        modelKey: k,
        activeVersion: null,
        previousVersion: null,
        status: "not_released",
        killSwitchEngaged: true,
        minHostsRequired: ML_FEATURE_THRESHOLDS[k].minRealHosts,
        minSamplesRequired: ML_FEATURE_THRESHOLDS[k].minSamples,
        baselineName: ML_FEATURE_THRESHOLDS[k].baselineName,
        agreedMetricName: ML_FEATURE_THRESHOLDS[k].agreedMetricName,
        baselineScore: null,
        candidateScore: null,
        beatsBaseline: false,
        driftStatus: "not_measured",
        driftPsi: null,
        releaseBlockReason: "Data Gate unmet.",
        updatedAt: "",
      })),
    };
  }

  return (
    <MlConsentAndDataGatePanel initialOverview={overview} signedIn={Boolean(user)} />
  );
}

export default function SettingsPage() {
  return (
    <LedgerShell sheetCode="SHEET 08">
      <div className="space-y-8">
        <header className="border-b pb-6 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
              08 // SETTINGS &amp; PRIVACY
            </p>
            <h1 className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">
              Ledger Preferences &amp; Integration Status
            </h1>
            <p className="mt-1.5 text-sm text-[var(--ink-muted)] max-w-[65ch]">
              Switch between Paper (light) and Carbon (dark) themes, manage account
              data, connect GitHub, and control optional anonymized data collection.
            </p>
          </div>

          <Link
            href="/design"
            className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)] self-start"
          >
            Design System Tokens
          </Link>
        </header>

        <Suspense fallback={<LoadingState label="LOADING ACCOUNT SETTINGS" rows={2} />}>
          <SettingsAccountSection />
        </Suspense>

        <Suspense fallback={<LoadingState label="LOADING ML DATA GATE" rows={3} />}>
          <MlDataGateSection />
        </Suspense>

        <Suspense
          fallback={
            <div className="min-h-[260px]">
              <LoadingState label="CHECKING SERVER ENVIRONMENT READINESS" rows={4} />
            </div>
          }
        >
          <SystemReadinessTable />
        </Suspense>
      </div>
    </LedgerShell>
  );
}
