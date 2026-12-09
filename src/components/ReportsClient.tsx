"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { BrandedDossierPreview } from "@/components/BrandedDossierPreview";
import { ExecutiveSummaryPanel } from "@/components/ExecutiveSummaryPanel";
import { LedgerTabs, LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  LedgerButton,
  LedgerWordmark,
  NotMeasuredBadge,
} from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";
import type {
  AuditRecord,
  PersistedPerformanceMetricRow,
} from "@/features/crawler/jobs";
import { hasOrgPermission, type OrgRole } from "@/features/orgs/schemas";
import type { ReportApprovalRecord } from "@/features/reports/approvals";
import {
  buildDefaultBrandProfile,
  evaluateBrandAccentContrast,
  type AgencyBrandProfile,
} from "@/features/reports/branding-shared";
import type { ReportProgressDeltaSummary } from "@/features/reports/pdf-generator";
import type { ReportShareSummary } from "@/features/reports/shares";
import {
  DEFAULT_TEMPLATE_SECTIONS,
  LOCKED_REPORT_SECTION,
  REPORT_SECTION_DEFINITIONS,
  REPORT_SECTIONS,
  REPORT_TEMPLATES,
  TEMPLATE_METADATA,
  type ReportSectionId,
  type ReportTemplateId,
} from "@/features/reports/templates";
import { LEDGER_STATE_COPY } from "@/lib/microcopy";
import type { InspectionRunSummary } from "@/types/inspection";

interface CreatedShareResponse {
  ok: boolean;
  share?: ReportShareSummary;
  sharePath?: string;
  happened?: string;
}

export function ReportsClient({
  run,
  audit,
  isSample,
  initialShares = [],
  orgRole = null,
  initialBranding = null,
  initialApprovals = [],
  brandedFeatureEnabled = true,
  performanceMetrics = [],
  comparisonSummary = null,
}: {
  run: InspectionRunSummary;
  audit: AuditRecord | null;
  isSample: boolean;
  initialShares?: ReportShareSummary[];
  orgRole?: OrgRole | null;
  initialBranding?: AgencyBrandProfile | null;
  initialApprovals?: ReportApprovalRecord[];
  brandedFeatureEnabled?: boolean;
  performanceMetrics?: PersistedPerformanceMetricRow[];
  comparisonSummary?: ReportProgressDeltaSummary | null;
}) {
  const { viewMode } = useWorkspaceView();
  const [activeTab, setActiveTab] = useState("cover");
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [shares, setShares] = useState<ReportShareSummary[]>(initialShares);
  const [shareLabel, setShareLabel] = useState("Private client review link");
  const [expiresInHours, setExpiresInHours] = useState(168);
  const [includeAiInShare, setIncludeAiInShare] = useState(true);
  const [creatingShare, setCreatingShare] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [latestCreatedUrl, setLatestCreatedUrl] = useState<string | null>(null);

  // Branded Reporting Studio state (Direction C Workbench + Direction B Contrast Strip)
  const seedBrand = initialBranding ?? buildDefaultBrandProfile(audit?.org_id ?? null);
  const [agencyName, setAgencyName] = useState(seedBrand.agencyName);
  const [accentHex, setAccentHex] = useState(seedBrand.accentHex);
  const [coverHeadline, setCoverHeadline] = useState(seedBrand.coverHeadline);
  const [footerText, setFooterText] = useState(seedBrand.footerText);
  const [customMethodNote, setCustomMethodNote] = useState(
    seedBrand.customMethodNote ?? ""
  );
  const [template, setTemplate] = useState<ReportTemplateId>(seedBrand.defaultTemplate);
  const [sectionOrder, setSectionOrder] = useState<ReportSectionId[]>(
    seedBrand.sectionOrder
  );
  const [customDomain, setCustomDomain] = useState(seedBrand.customDomain ?? "");
  const [domainVerificationToken, setDomainVerificationToken] = useState<string | null>(
    seedBrand.domainVerificationToken
  );
  const [domainVerifiedAt, setDomainVerifiedAt] = useState<string | null>(
    seedBrand.domainVerifiedAt
  );
  const [logoStoragePath, setLogoStoragePath] = useState<string | null>(
    seedBrand.logoStoragePath
  );
  const [pendingLogoSvg, setPendingLogoSvg] = useState<string | null>(null);
  const [pendingLogoPngBase64, setPendingLogoPngBase64] = useState<string | null>(null);
  const [logoPreviewDataUrl, setLogoPreviewDataUrl] = useState<string | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [savingBrand, setSavingBrand] = useState(false);
  const [verifyingDomain, setVerifyingDomain] = useState(false);
  const [showCustomDomain, setShowCustomDomain] = useState(() =>
    Boolean(seedBrand.customDomain)
  );

  // Scheduled report approval queue state
  const [approvals, setApprovals] = useState<ReportApprovalRecord[]>(initialApprovals);
  const [approvalRecipient, setApprovalRecipient] = useState("");
  const [submittingApprovalAction, setSubmittingApprovalAction] = useState(false);

  const isPersisted = !isSample && Boolean(audit?.id);
  const orgId = audit?.org_id ?? seedBrand.orgId;
  const canEditBranding = Boolean(orgId) && hasOrgPermission(orgRole, "manageQuotas");
  const canApproveReports = Boolean(orgId) && hasOrgPermission(orgRole, "editFindings");
  const contrastCheck = useMemo(
    () => evaluateBrandAccentContrast(accentHex),
    [accentHex]
  );

  const liveBrandProfile: AgencyBrandProfile = useMemo(
    () => ({
      orgId,
      agencyName: agencyName.trim() || "WebInspect AI",
      logoStoragePath: removeLogo ? null : logoStoragePath,
      accentHex: contrastCheck.accentHex,
      contrastOnPaper: contrastCheck.contrastOnPaper,
      contrastOnInk: contrastCheck.contrastOnInk,
      coverHeadline: coverHeadline.trim() || "Technical Website Inspection Dossier",
      footerText:
        footerText.trim() ||
        "Prepared with deterministic inspection evidence and mandatory methodology disclosure.",
      customMethodNote: customMethodNote.trim() || null,
      defaultTemplate: template,
      sectionOrder,
      customDomain: customDomain.trim() || null,
      domainVerificationToken,
      domainVerifiedAt,
    }),
    [
      agencyName,
      contrastCheck.accentHex,
      contrastCheck.contrastOnInk,
      contrastCheck.contrastOnPaper,
      coverHeadline,
      customDomain,
      customMethodNote,
      domainVerificationToken,
      domainVerifiedAt,
      footerText,
      logoStoragePath,
      orgId,
      removeLogo,
      sectionOrder,
      template,
    ]
  );

  const pdfDownloadHref = useMemo(() => {
    if (!audit?.id) return "#";
    const qs = new URLSearchParams();
    qs.set("template", template);
    qs.set("sections", sectionOrder.join(","));
    return `/api/reports/${audit.id}/pdf?${qs.toString()}`;
  }, [audit, sectionOrder, template]);

  const markdownSummary = useMemo(() => {
    const lines = [
      `# ${liveBrandProfile.agencyName} — Archival Inspection Report (${TEMPLATE_METADATA[template].label})`,
      `- Mode: ${isSample ? LEDGER_STATE_COPY.sampleStamp : "PERSISTED AUDIT DOSSIER"}`,
      `- Target: ${run.targetUrl}`,
      `- Run ID: ${run.id}`,
      `- Overall Measured Score: ${run.overallScore ?? "Not measured"}/100`,
      "",
      "## Weighted Layers",
      ...run.categories.map(
        (c) =>
          `- ${c.label} (${c.weight}%): ${
            c.status === "measured" ? `${c.score}/100` : "NOT MEASURED"
          }`
      ),
      "",
      "## Recorded Findings",
      ...run.findings.map(
        (f) =>
          `- [${f.severity.toUpperCase()}] ${f.ruleId} (${f.pageUrl}): ${f.evidence}`
      ),
    ];
    return lines.join("\n");
  }, [isSample, liveBrandProfile.agencyName, run, template]);

  const jsonPreview = useMemo(
    () =>
      activeTab === "json" || activeTab === "raw" ? JSON.stringify(run, null, 2) : "",
    [activeTab, run]
  );

  async function copyContent(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setToastMessage(`${label} copied to clipboard.`);
    } catch {
      setToastMessage(`${label} is ready in the block below.`);
    }
  }

  function handleSelectTemplate(nextTemplate: ReportTemplateId) {
    setTemplate(nextTemplate);
    setSectionOrder([...DEFAULT_TEMPLATE_SECTIONS[nextTemplate]]);
  }

  function handleToggleSection(secId: ReportSectionId) {
    if (secId === LOCKED_REPORT_SECTION) return;
    setSectionOrder((prev) => {
      if (prev.includes(secId)) {
        return prev.filter((id) => id !== secId);
      }
      const next = [...prev];
      const lockIdx = next.indexOf(LOCKED_REPORT_SECTION);
      if (lockIdx >= 0) {
        next.splice(lockIdx, 0, secId);
      } else {
        next.push(secId, LOCKED_REPORT_SECTION);
      }
      return next;
    });
  }

  function handleMoveSection(secId: ReportSectionId, dir: -1 | 1) {
    setSectionOrder((prev) => {
      const idx = prev.indexOf(secId);
      if (idx < 0) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  }

  async function handleLogoFileChange(file: File | undefined) {
    if (!file) return;
    setRemoveLogo(false);
    if (file.type === "image/svg+xml" || file.name.toLowerCase().endsWith(".svg")) {
      const svgText = await file.text();
      setPendingLogoSvg(svgText);
      setPendingLogoPngBase64(null);
      setLogoPreviewDataUrl(
        `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgText)}`
      );
      return;
    }
    if (file.type === "image/png" || file.name.toLowerCase().endsWith(".png")) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") {
          setPendingLogoPngBase64(reader.result);
          setPendingLogoSvg(null);
          setLogoPreviewDataUrl(reader.result);
        }
      };
      reader.readAsDataURL(file);
      return;
    }
    setToastMessage("Please choose an SVG or PNG agency logo file.");
  }

  async function handleSaveBrandKit() {
    if (!orgId) return;
    setSavingBrand(true);
    try {
      const res = await fetch(`/api/orgs/${orgId}/branding`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          agencyName: agencyName.trim(),
          accentHex,
          coverHeadline: coverHeadline.trim(),
          footerText: footerText.trim(),
          customMethodNote: customMethodNote.trim() || null,
          defaultTemplate: template,
          sectionOrder,
          customDomain: customDomain.trim() || null,
          logoSvg: pendingLogoSvg,
          logoPngBase64: pendingLogoPngBase64,
          removeLogo,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setToastMessage(data?.happened ?? "Unable to save agency brand kit.");
        return;
      }
      const saved = data.branding as AgencyBrandProfile;
      setLogoStoragePath(saved.logoStoragePath);
      setDomainVerificationToken(saved.domainVerificationToken);
      setDomainVerifiedAt(saved.domainVerifiedAt);
      setPendingLogoSvg(null);
      setPendingLogoPngBase64(null);
      setRemoveLogo(false);
      setToastMessage("Agency brand kit and section template saved.");
    } finally {
      setSavingBrand(false);
    }
  }

  async function handleVerifyCustomDomain() {
    if (!orgId) return;
    setVerifyingDomain(true);
    try {
      const res = await fetch(`/api/orgs/${orgId}/branding/verify-domain`, {
        method: "POST",
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        setToastMessage(data?.happened ?? "Domain verification request failed.");
        return;
      }
      if (data.verified) {
        setDomainVerifiedAt(data.verifiedAt);
        setToastMessage(`Verified DNS TXT ownership for ${data.domain}.`);
      } else {
        setToastMessage(data.happened ?? "DNS TXT record not propagated yet.");
      }
    } finally {
      setVerifyingDomain(false);
    }
  }

  async function handleQueueApproval() {
    if (!orgId || !audit?.id) return;
    setSubmittingApprovalAction(true);
    try {
      const res = await fetch("/api/reports/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "queue",
          orgId,
          auditId: audit.id,
          template,
          sections: sectionOrder,
          recipientEmail: approvalRecipient.trim() || null,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.approval) {
        setToastMessage(data?.happened ?? "Unable to queue scheduled approval.");
        return;
      }
      setApprovals((prev) => [data.approval as ReportApprovalRecord, ...prev]);
      setApprovalRecipient("");
      setToastMessage(
        "Branded PDF built into private storage and queued awaiting explicit approval."
      );
    } finally {
      setSubmittingApprovalAction(false);
    }
  }

  async function handleDecideApproval(
    approvalId: string,
    decision: "approve" | "reject"
  ) {
    setSubmittingApprovalAction(true);
    try {
      const res = await fetch("/api/reports/approvals", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "decide",
          approvalId,
          decision,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.approval) {
        setToastMessage(data?.happened ?? "Approval action failed.");
        return;
      }
      setApprovals((prev) =>
        prev.map((a) =>
          a.id === approvalId ? (data.approval as ReportApprovalRecord) : a
        )
      );
      if (decision === "approve" && data.sharePath && typeof window !== "undefined") {
        setLatestCreatedUrl(`${window.location.origin}${data.sharePath}`);
      }
      setToastMessage(
        decision === "approve"
          ? "Report approved and private portal link issued."
          : "Scheduled report rejected; nothing sent."
      );
    } finally {
      setSubmittingApprovalAction(false);
    }
  }

  async function handleCreateShare() {
    if (!audit?.id || isSample) return;
    setCreatingShare(true);
    try {
      const res = await fetch("/api/reports/share", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auditId: audit.id,
          label: shareLabel.trim() || "Private client review link",
          expiresInHours,
          includeAi: includeAiInShare,
          template,
          sections: sectionOrder,
        }),
      });
      const data = (await res.json()) as CreatedShareResponse;
      if (!res.ok || !data.ok || !data.share || !data.sharePath) {
        setToastMessage(data.happened ?? "Unable to create private share link.");
        return;
      }

      const absoluteUrl =
        typeof window !== "undefined"
          ? `${window.location.origin}${data.sharePath}`
          : data.sharePath;

      setShares((prev) => [data.share!, ...prev]);
      setLatestCreatedUrl(absoluteUrl);
      setToastMessage("Private noindex share link created.");
    } catch {
      setToastMessage("Network error while creating share link.");
    } finally {
      setCreatingShare(false);
    }
  }

  async function handleRevokeShare(shareId: string) {
    setRevokingId(shareId);
    try {
      const res = await fetch(`/api/reports/share/${shareId}`, {
        method: "DELETE",
      });
      const data = (await res.json()) as {
        ok?: boolean;
        revokedAt?: string;
        happened?: string;
      };
      if (!res.ok || !data.ok) {
        setToastMessage(data.happened ?? "Could not revoke share link.");
        return;
      }
      setShares((prev) =>
        prev.map((s) =>
          s.id === shareId
            ? {
                ...s,
                revokedAt: data.revokedAt ?? "revoked",
                status: "revoked",
              }
            : s
        )
      );
      setToastMessage("Share link revoked — further access is blocked immediately.");
    } catch {
      setToastMessage("Network error while revoking share link.");
    } finally {
      setRevokingId(null);
    }
  }

  const issuedLabel = audit?.completed_at
    ? audit.completed_at.replace("T", " ").slice(0, 16) + " UTC"
    : "SAMPLE FIXTURE";

  const issuedShareBanner = latestCreatedUrl ? (
    <div className="border-2 border-[var(--ink)] bg-[var(--paper)] p-3 space-y-1.5">
      <p className="font-mono-ledger text-[10px] uppercase text-[var(--signal)] font-semibold">
        COPY NOW — SECRET TOKEN SHOWN ONCE
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a
          href={latestCreatedUrl}
          className="font-mono-ledger text-xs underline break-all"
        >
          {latestCreatedUrl}
        </a>
        <LedgerButton
          className="px-2.5 py-1 text-xs"
          variant="secondary"
          onClick={() => copyContent(latestCreatedUrl, "Share URL")}
        >
          Copy URL
        </LedgerButton>
      </div>
    </div>
  ) : null;

  const customDomainExpanded =
    showCustomDomain || Boolean(customDomain.trim()) || viewMode === "developer";

  const shareLinksSection = (
    <section
      aria-label="Private web report share links"
      className="border bg-[var(--paper-elevated)] p-5 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest font-semibold">
            {viewMode === "simple"
              ? "SHARE PRIVATE REPORT LINK"
              : "PRIVATE SHARE LINKS (NOINDEX)"}
          </p>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            {viewMode === "simple"
              ? "Reports stay private by default. Create a link that expires automatically—or turn access off anytime."
              : "Reports are private by default. Shared links carry explicit noindex, nofollow directives and can be revoked immediately."}
          </p>
        </div>
      </div>

      {!isPersisted ? (
        <p className="text-xs text-[var(--ink-muted)]">
          Inspect a live website to issue expiring, revocable share links.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-12 items-end">
            <div className="sm:col-span-5 space-y-1">
              <label
                htmlFor="share-label-input"
                className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] block"
              >
                Link label
              </label>
              <input
                id="share-label-input"
                type="text"
                value={shareLabel}
                onChange={(e) => setShareLabel(e.target.value)}
                maxLength={110}
                className="ledger-focus w-full border bg-[var(--paper)] px-2.5 py-1.5 text-xs font-mono-ledger rounded-[2px]"
              />
            </div>

            <div className="sm:col-span-3 space-y-1">
              <label
                htmlFor="share-expiry-select"
                className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] block"
              >
                Expires in
              </label>
              <select
                id="share-expiry-select"
                value={expiresInHours}
                onChange={(e) => setExpiresInHours(Number(e.target.value))}
                className="ledger-focus w-full border bg-[var(--paper)] px-2.5 py-1.5 text-xs font-mono-ledger rounded-[2px]"
              >
                <option value={24}>24 hours</option>
                <option value={168}>7 days</option>
                <option value={720}>30 days</option>
              </select>
            </div>

            <div className="sm:col-span-2 flex items-center gap-2 pb-1.5">
              <input
                id="share-include-ai"
                type="checkbox"
                checked={includeAiInShare}
                onChange={(e) => setIncludeAiInShare(e.target.checked)}
              />
              <label htmlFor="share-include-ai" className="font-mono-ledger text-xs">
                Include AI summary
              </label>
            </div>

            <div className="sm:col-span-2">
              <LedgerButton
                className="px-2.5 py-1 text-xs"
                disabled={creatingShare}
                onClick={handleCreateShare}
              >
                {creatingShare ? "Issuing..." : "Create Share Link"}
              </LedgerButton>
            </div>
          </div>

          {issuedShareBanner}

          {shares.length > 0 && (
            <div className="border bg-[var(--paper)] divide-y">
              {shares.map((s) => (
                <div
                  key={s.id}
                  className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-0.5">
                    <p className="font-medium">
                      {s.label}{" "}
                      <span className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)]">
                        ({s.template})
                      </span>
                    </p>
                    <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                      Status: {s.status.toUpperCase()} · Views: {s.accessCount} ·
                      Expires: {s.expiresAt.slice(0, 10)}
                    </p>
                  </div>

                  {s.status === "active" ? (
                    <LedgerButton
                      className="px-2.5 py-1 text-xs"
                      variant="secondary"
                      disabled={revokingId === s.id}
                      onClick={() => handleRevokeShare(s.id)}
                    >
                      {revokingId === s.id ? "Revoking..." : "Revoke Link"}
                    </LedgerButton>
                  ) : (
                    <span className="font-mono-ledger text-[11px] uppercase text-[var(--signal)]">
                      {s.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </section>
  );

  const tabs = [
    {
      id: "cover",
      label: viewMode === "simple" ? "Summary & Share" : "Archival Cover & Share",
      content: (
        <div className="space-y-6">
          {shareLinksSection}

          <article
            aria-label="Printable inspection ledger cover"
            className="border-2 border-[var(--ink)] bg-[var(--paper)] p-6 sm:p-10 space-y-8"
          >
            <header className="flex flex-col gap-4 border-b-2 border-[var(--ink)] pb-6 sm:flex-row sm:items-start sm:justify-between">
              <div className="space-y-2">
                <LedgerWordmark />
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--signal)]">
                  {isSample
                    ? LEDGER_STATE_COPY.sampleStamp
                    : viewMode === "simple"
                      ? "WEBSITE INSPECTION REPORT"
                      : "PERSISTED INSPECTION LEDGER REPORT"}
                </p>
              </div>
              <div className="font-mono-ledger text-xs sm:text-right text-[var(--ink-muted)] space-y-1">
                {viewMode === "developer" ? (
                  <>
                    <p>CERTIFICATE // {run.id.toUpperCase()}</p>
                    <p>ISSUED: {issuedLabel}</p>
                    <p>WEIGHT MODEL: 25·25·20·10·10·10</p>
                  </>
                ) : (
                  <>
                    <p>Issued: {issuedLabel}</p>
                    <p>
                      {run.pages.length} pages · {run.findings.length} findings
                    </p>
                  </>
                )}
              </div>
            </header>

            <div className="grid grid-cols-1 gap-8 md:grid-cols-12 items-end border-b pb-8">
              <div className="md:col-span-8 space-y-2">
                <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
                  {viewMode === "simple" ? "WEBSITE CHECKED" : "INSPECTED ORIGIN"}
                </p>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight font-mono-ledger break-all">
                  {run.targetUrl}
                </h2>
                <p className="text-sm text-[var(--ink-muted)] max-w-[55ch]">
                  Covers {run.pages.length} inspected page(s) and {run.findings.length}{" "}
                  findings—including score breakdown, priority fixes, evidence, and
                  measurement scope.
                </p>
              </div>

              <div className="md:col-span-4 border p-4 bg-[var(--paper-elevated)]">
                <p className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                  {viewMode === "simple"
                    ? "OVERALL HEALTH SCORE"
                    : "MEASURED SITE CORE"}
                </p>
                <p className="ledger-numeral mt-1 text-4xl font-semibold">
                  {run.overallScore ?? "—"}
                  <span className="text-base font-normal text-[var(--ink-muted)]">
                    /100
                  </span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {run.categories.map((cat) => (
                <div
                  key={cat.category}
                  className="border p-4 bg-[var(--paper)] flex flex-col justify-between gap-3"
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-sm font-medium">{cat.label}</span>
                    {viewMode === "developer" && (
                      <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
                        {cat.weight}%
                      </span>
                    )}
                  </div>
                  {cat.status === "measured" ? (
                    <p className="ledger-numeral text-2xl font-semibold">
                      {cat.score}/100
                    </p>
                  ) : (
                    <NotMeasuredBadge />
                  )}
                </div>
              ))}
            </div>

            <footer className="border-t pt-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between font-mono-ledger text-xs text-[var(--ink-muted)]">
              <span>PRIVATE BY DEFAULT · PRINT CALIBRATED</span>
              <span>UNMEASURED RULES NEVER REPORT AS PASSED</span>
            </footer>
          </article>
        </div>
      ),
    },
    ...(brandedFeatureEnabled
      ? [
          {
            id: "studio",
            label: "Branded Studio & Approvals",
            content: (
              <div className="space-y-6">
                <div className="grid gap-6 lg:grid-cols-12 items-start">
                  {/* Direction C Left Brand Kit & Section Order Workbench */}
                  <aside
                    aria-label="Brand kit and section builder controls"
                    className="lg:col-span-4 border bg-[var(--paper-elevated)] p-5 space-y-5"
                  >
                    <div className="border-b pb-3">
                      <p className="font-mono-ledger text-xs uppercase tracking-widest font-semibold">
                        BRAND KIT &amp; SECTION STUDIO
                      </p>
                      <p className="text-xs text-[var(--ink-muted)] mt-1">
                        {orgId
                          ? canEditBranding
                            ? "Configure logo, contrast-verified accent, template, ordered sections, and custom domain."
                            : "Preview templates below. Only organization owners or admins can overwrite saved branding."
                          : "Preview templates freely below. Move this website into an organization on /team to persist agency branding."}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label
                          htmlFor="brand-agency-name"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Agency Name
                        </label>
                        <input
                          id="brand-agency-name"
                          type="text"
                          value={agencyName}
                          onChange={(e) => setAgencyName(e.target.value)}
                          className="min-h-[38px] w-full border bg-[var(--paper)] px-2.5 text-xs"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="brand-logo-file"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Agency Logo (.svg or .png)
                        </label>
                        <div className="flex flex-wrap items-center gap-2 mt-1">
                          <input
                            id="brand-logo-file"
                            type="file"
                            accept=".svg,.png,image/svg+xml,image/png"
                            onChange={(e) =>
                              void handleLogoFileChange(e.target.files?.[0])
                            }
                            className="text-xs w-full"
                          />
                          {(logoStoragePath || logoPreviewDataUrl) && (
                            <button
                              type="button"
                              onClick={() => {
                                setRemoveLogo(true);
                                setLogoPreviewDataUrl(null);
                                setPendingLogoSvg(null);
                                setPendingLogoPngBase64(null);
                              }}
                              className="border px-2 py-1 font-mono-ledger text-[10px] uppercase hover:bg-[var(--paper)]"
                            >
                              Remove Logo
                            </button>
                          )}
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="brand-accent-hex"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Accent Colour (WCAG AA Checked)
                        </label>
                        <div className="flex items-center gap-2 mt-1">
                          <input
                            type="color"
                            aria-label="Accent color picker"
                            value={contrastCheck.accentHex}
                            onChange={(e) => setAccentHex(e.target.value.toUpperCase())}
                            className="h-9 w-10 border bg-[var(--paper)] p-0.5"
                          />
                          <input
                            id="brand-accent-hex"
                            type="text"
                            value={accentHex}
                            onChange={(e) => setAccentHex(e.target.value)}
                            maxLength={7}
                            className="min-h-[38px] flex-1 border bg-[var(--paper)] px-2.5 font-mono-ledger text-xs"
                          />
                          <span
                            className={`border px-2 py-1 font-mono-ledger text-[11px] ${
                              contrastCheck.aaTextOnPaper
                                ? "border-[var(--ink)] bg-[var(--paper)]"
                                : "border-[var(--signal)] text-[var(--signal)]"
                            }`}
                          >
                            {contrastCheck.contrastOnPaper.toFixed(1)}:1{" "}
                            {contrastCheck.aaTextOnPaper ? "PASS" : "FAIL"}
                          </span>
                        </div>
                        {!contrastCheck.aaTextOnPaper && contrastCheck.suggestedHex && (
                          <button
                            type="button"
                            onClick={() => setAccentHex(contrastCheck.suggestedHex!)}
                            className="mt-1.5 border border-[var(--signal)] px-2 py-1 font-mono-ledger text-[11px] text-[var(--signal)] hover:bg-[var(--paper)]"
                          >
                            Use AA-compliant shade ({contrastCheck.suggestedHex})
                          </button>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="brand-cover-headline"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Cover Headline
                        </label>
                        <input
                          id="brand-cover-headline"
                          type="text"
                          value={coverHeadline}
                          onChange={(e) => setCoverHeadline(e.target.value)}
                          className="min-h-[38px] w-full border bg-[var(--paper)] px-2.5 text-xs"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="brand-footer-text"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Report Footer Text
                        </label>
                        <input
                          id="brand-footer-text"
                          type="text"
                          value={footerText}
                          onChange={(e) => setFooterText(e.target.value)}
                          className="min-h-[38px] w-full border bg-[var(--paper)] px-2.5 text-xs"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor="brand-method-note"
                          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                        >
                          Additional Method / Scope Note (Optional)
                        </label>
                        <textarea
                          id="brand-method-note"
                          rows={2}
                          value={customMethodNote}
                          onChange={(e) => setCustomMethodNote(e.target.value)}
                          placeholder="e.g. Staging checkout excluded per client SLA"
                          className="w-full border bg-[var(--paper)] p-2 text-xs"
                        />
                      </div>
                    </div>

                    {/* Template Selector */}
                    <div className="space-y-2 border-t pt-4">
                      <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                        Report Template
                      </p>
                      <div className="grid grid-cols-3 gap-1">
                        {REPORT_TEMPLATES.map((tpl) => (
                          <button
                            key={tpl}
                            type="button"
                            onClick={() => handleSelectTemplate(tpl)}
                            className={`min-h-[36px] border font-mono-ledger text-[11px] uppercase ${
                              template === tpl
                                ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]"
                                : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
                            }`}
                          >
                            {tpl}
                          </button>
                        ))}
                      </div>
                      <p className="text-[11px] text-[var(--ink-muted)]">
                        {TEMPLATE_METADATA[template].summary}
                      </p>
                    </div>

                    {/* Interactive Section Builder */}
                    <div className="space-y-2 border-t pt-4">
                      <p className="font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]">
                        Section Builder Order
                      </p>
                      <div className="space-y-1.5">
                        {sectionOrder.map((secId, idx) => {
                          const def = REPORT_SECTION_DEFINITIONS[secId];
                          return (
                            <div
                              key={secId}
                              className="border bg-[var(--paper)] px-2.5 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <label className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked
                                  disabled={def.locked}
                                  onChange={() => handleToggleSection(secId)}
                                />
                                <span className="truncate font-medium">
                                  {def.label}
                                  {def.locked ? " (Locked)" : ""}
                                </span>
                              </label>
                              <div className="flex items-center gap-1 shrink-0 font-mono-ledger text-[10px]">
                                <button
                                  type="button"
                                  aria-label={`Move ${def.label} up`}
                                  disabled={idx === 0}
                                  onClick={() => handleMoveSection(secId, -1)}
                                  className="border px-1.5 py-0.5 disabled:opacity-30"
                                >
                                  ↑
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Move ${def.label} down`}
                                  disabled={idx === sectionOrder.length - 1}
                                  onClick={() => handleMoveSection(secId, 1)}
                                  className="border px-1.5 py-0.5 disabled:opacity-30"
                                >
                                  ↓
                                </button>
                              </div>
                            </div>
                          );
                        })}

                        {REPORT_SECTIONS.filter((s) => !sectionOrder.includes(s)).map(
                          (secId) => {
                            const def = REPORT_SECTION_DEFINITIONS[secId];
                            return (
                              <div
                                key={secId}
                                className="border border-dashed px-2.5 py-1.5 flex items-center gap-2 text-xs text-[var(--ink-muted)]"
                              >
                                <input
                                  type="checkbox"
                                  checked={false}
                                  onChange={() => handleToggleSection(secId)}
                                  aria-label={`Include ${def.label}`}
                                />
                                <span>{def.label}</span>
                              </div>
                            );
                          }
                        )}
                      </div>
                    </div>

                    {/* Optional Custom Domain & DNS TXT Verification */}
                    <div className="space-y-2 border-t pt-4">
                      {!customDomainExpanded ? (
                        <button
                          type="button"
                          aria-expanded={false}
                          onClick={() => setShowCustomDomain(true)}
                          className="w-full text-left font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                        >
                          Custom domain setup (Optional) ▾
                        </button>
                      ) : (
                        <>
                          <div className="flex items-center justify-between gap-2">
                            <label
                              htmlFor="brand-custom-domain"
                              className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                            >
                              Optional Custom Domain ($0 DNS TXT)
                            </label>
                            {viewMode === "simple" && !customDomain.trim() && (
                              <button
                                type="button"
                                aria-expanded={true}
                                onClick={() => setShowCustomDomain(false)}
                                className="font-mono-ledger text-[10px] uppercase text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                              >
                                Hide ▴
                              </button>
                            )}
                          </div>
                          <input
                            id="brand-custom-domain"
                            type="text"
                            value={customDomain}
                            onChange={(e) => setCustomDomain(e.target.value)}
                            placeholder="reports.agency.com"
                            className="min-h-[38px] w-full border bg-[var(--paper)] px-2.5 font-mono-ledger text-xs"
                          />
                          {domainVerificationToken && customDomain.trim() && (
                            <div className="border bg-[var(--paper)] p-2.5 font-mono-ledger text-[10px] space-y-1">
                              <p>
                                HOST: <code>_webinspect-verify.{customDomain}</code>
                              </p>
                              <p className="break-all">
                                TXT: <code>{domainVerificationToken}</code>
                              </p>
                              <p>
                                STATUS:{" "}
                                {domainVerifiedAt
                                  ? `VERIFIED (${domainVerifiedAt.slice(0, 10)})`
                                  : "PENDING VERIFICATION"}
                              </p>
                              {canEditBranding && (
                                <button
                                  type="button"
                                  disabled={verifyingDomain}
                                  onClick={handleVerifyCustomDomain}
                                  className="mt-1 border px-2 py-1 text-[10px] uppercase hover:bg-[var(--paper-elevated)] cursor-pointer"
                                >
                                  {verifyingDomain ? "Checking DNS…" : "Verify DNS TXT"}
                                </button>
                              )}
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    {canEditBranding ? (
                      <button
                        type="button"
                        disabled={savingBrand || !contrastCheck.aaTextOnPaper}
                        onClick={handleSaveBrandKit}
                        className="ledger-btn w-full min-h-[42px] border border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] font-mono-ledger text-xs uppercase disabled:opacity-40"
                      >
                        {savingBrand ? "Saving Brand Kit…" : "Save Brand Kit"}
                      </button>
                    ) : (
                      !orgId && (
                        <Link
                          href="/team"
                          className="block text-center border px-3 py-2 font-mono-ledger text-xs uppercase hover:bg-[var(--paper)]"
                        >
                          Manage Organizations on /team →
                        </Link>
                      )
                    )}
                  </aside>

                  {/* Right Printed-Dossier Live Preview + Approval Queue */}
                  <div className="lg:col-span-8 space-y-6">
                    <BrandedDossierPreview
                      branding={liveBrandProfile}
                      template={template}
                      sections={sectionOrder}
                      audit={audit}
                      run={run}
                      performanceMetrics={performanceMetrics}
                      comparisonSummary={comparisonSummary}
                      logoPreviewDataUrl={logoPreviewDataUrl}
                      isSample={isSample}
                    />

                    {/* Scheduled Reports Approval Queue (Approval required before sending) */}
                    {orgId && isPersisted && (
                      <section
                        aria-label="Scheduled branded report approval queue"
                        className="border bg-[var(--paper)] p-5 space-y-4"
                      >
                        <div className="border-b pb-3 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="font-mono-ledger text-xs uppercase tracking-widest font-semibold">
                              SCHEDULED REPORT APPROVAL GATE
                            </p>
                            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
                              Branded scheduled PDFs stage privately in{" "}
                              <code>pending_approval</code> until explicitly approved
                              and dispatched.
                            </p>
                          </div>
                        </div>

                        {canApproveReports && (
                          <div className="flex flex-wrap items-end gap-2">
                            <div className="flex-1 min-w-[200px]">
                              <label
                                htmlFor="approval-recipient-email"
                                className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
                              >
                                Optional Client Recipient Email
                              </label>
                              <input
                                id="approval-recipient-email"
                                type="email"
                                value={approvalRecipient}
                                onChange={(e) => setApprovalRecipient(e.target.value)}
                                placeholder="client-lead@example.com"
                                className="min-h-[38px] w-full border bg-[var(--paper)] px-2.5 text-xs"
                              />
                            </div>
                            <button
                              type="button"
                              disabled={submittingApprovalAction}
                              onClick={handleQueueApproval}
                              className="ledger-btn min-h-[38px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 font-mono-ledger text-xs uppercase hover:bg-[var(--ink)] hover:text-[var(--paper)]"
                            >
                              Queue Branded Approval
                            </button>
                          </div>
                        )}

                        {issuedShareBanner}

                        {approvals.length === 0 ? (
                          <p className="text-xs text-[var(--ink-muted)]">
                            No scheduled branded report approvals queued yet.
                          </p>
                        ) : (
                          <div className="border divide-y">
                            {approvals.map((app) => (
                              <div
                                key={app.id}
                                className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                              >
                                <div className="space-y-0.5">
                                  <p className="font-medium font-mono-ledger">
                                    {app.template.toUpperCase()} ·{" "}
                                    {app.status.toUpperCase()}
                                  </p>
                                  <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                                    Recipient: {app.recipientEmail ?? "Portal Link"} ·{" "}
                                    {app.createdAt.slice(0, 16).replace("T", " ")}Z
                                  </p>
                                </div>
                                {app.status === "pending_approval" &&
                                  canApproveReports && (
                                    <div className="flex gap-2">
                                      <button
                                        type="button"
                                        disabled={submittingApprovalAction}
                                        onClick={() =>
                                          void handleDecideApproval(app.id, "approve")
                                        }
                                        className="border border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] px-2.5 py-1 font-mono-ledger text-[11px] uppercase"
                                      >
                                        Approve &amp; Issue Link
                                      </button>
                                      <button
                                        type="button"
                                        disabled={submittingApprovalAction}
                                        onClick={() =>
                                          void handleDecideApproval(app.id, "reject")
                                        }
                                        className="border border-[var(--signal)] text-[var(--signal)] px-2.5 py-1 font-mono-ledger text-[11px] uppercase"
                                      >
                                        Reject
                                      </button>
                                    </div>
                                  )}
                              </div>
                            ))}
                          </div>
                        )}
                      </section>
                    )}
                  </div>
                </div>
              </div>
            ),
          },
        ]
      : []),
    ...(viewMode === "simple"
      ? [
          {
            id: "raw",
            label: "Raw Export (MD / JSON)",
            content: (
              <div className="space-y-4">
                <div className="flex flex-wrap gap-2">
                  <LedgerButton
                    variant="secondary"
                    onClick={() => copyContent(markdownSummary, "Markdown ledger")}
                  >
                    Copy Markdown
                  </LedgerButton>
                  <LedgerButton
                    variant="secondary"
                    onClick={() =>
                      copyContent(
                        jsonPreview || JSON.stringify(run, null, 2),
                        "JSON payload"
                      )
                    }
                  >
                    Copy JSON
                  </LedgerButton>
                </div>
                <div className="space-y-2">
                  <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                    Markdown Summary
                  </p>
                  <pre
                    tabIndex={0}
                    className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto font-mono-ledger text-xs leading-relaxed"
                  >
                    {markdownSummary}
                  </pre>
                </div>
                <div className="space-y-2">
                  <p className="font-mono-ledger text-xs uppercase text-[var(--ink-muted)]">
                    Raw Audit JSON
                  </p>
                  <pre
                    tabIndex={0}
                    className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto max-h-[440px] font-mono-ledger text-xs leading-relaxed"
                  >
                    {jsonPreview}
                  </pre>
                </div>
              </div>
            ),
          },
        ]
      : [
          {
            id: "markdown",
            label: "Markdown Ledger",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto font-mono-ledger text-xs leading-relaxed"
              >
                {markdownSummary}
              </pre>
            ),
          },
          {
            id: "json",
            label: "JSON Payload",
            content: (
              <pre
                tabIndex={0}
                className="border bg-[var(--paper-elevated)] p-4 overflow-x-auto max-h-[540px] font-mono-ledger text-xs leading-relaxed"
              >
                {jsonPreview}
              </pre>
            ),
          },
        ]),
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-end gap-2">
        {viewMode === "developer" && (
          <>
            <LedgerButton
              variant="secondary"
              onClick={() => copyContent(markdownSummary, "Markdown ledger")}
            >
              Copy Markdown
            </LedgerButton>
            <LedgerButton
              variant="secondary"
              onClick={() =>
                copyContent(jsonPreview || JSON.stringify(run, null, 2), "JSON payload")
              }
            >
              Copy JSON
            </LedgerButton>
          </>
        )}
        {isPersisted && audit ? (
          <a
            href={pdfDownloadHref}
            download
            className="ledger-btn border-2 border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:opacity-90 inline-flex items-center"
          >
            Download B&amp;W PDF Report
          </a>
        ) : (
          <LedgerButton onClick={() => window.print()}>Print / Save PDF</LedgerButton>
        )}
      </div>

      <ExecutiveSummaryPanel auditId={audit?.id} isPersisted={isPersisted} />

      <LedgerTabs
        ariaLabel="Report export format"
        activeId={activeTab}
        onChange={setActiveTab}
        tabs={tabs}
      />

      <LedgerToast
        open={toastMessage !== null}
        message={toastMessage ?? ""}
        onDismiss={() => setToastMessage(null)}
      />
    </div>
  );
}
