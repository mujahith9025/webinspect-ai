import {
  PDFDocument,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  rgb,
  StandardFonts,
} from "pdf-lib";
import { getRuleMeta } from "@/analyzers/registry";
import type { GroundedExecutiveSummaryPayload } from "@/features/ai/schemas";
import type {
  AuditRecord,
  PersistedPerformanceMetricRow,
} from "@/features/crawler/jobs";
import { parseHexRgb, type AgencyBrandProfile } from "@/features/reports/branding";
import {
  normalizeReportSections,
  normalizeReportTemplate,
  TEMPLATE_METADATA,
  type ReportSectionId,
  type ReportTemplateId,
} from "@/features/reports/templates";
import type { InspectionRunSummary } from "@/types/inspection";

export interface ReportProgressDeltaSummary {
  baselineAuditId: string;
  baselineScore: number | null;
  overallDelta: number | null;
  resolvedCount: number;
  introducedCount: number;
  resolvedRules?: string[];
  introducedRules?: string[];
}

export interface InspectionPdfInput {
  audit: AuditRecord;
  runSummary: InspectionRunSummary;
  performanceMetrics: PersistedPerformanceMetricRow[];
  executiveSummary?: GroundedExecutiveSummaryPayload | null;
  includeAiSummary?: boolean;
  generatedAtIso?: string;
  branding?: AgencyBrandProfile | null;
  template?: ReportTemplateId;
  sections?: ReportSectionId[];
  logoPngBytes?: Uint8Array | null;
  comparisonSummary?: ReportProgressDeltaSummary | null;
}

const PAGE_WIDTH = 595.28; // A4 pt
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 44;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2;
const TOP_Y = PAGE_HEIGHT - 56;
const BOTTOM_Y = 52;

const INK = rgb(0.08, 0.08, 0.08);
const MUTED = rgb(0.38, 0.38, 0.38);
const RULE = rgb(0.72, 0.72, 0.72);
const HEADER_FILL = rgb(0.94, 0.94, 0.94);

function hexToPdfColor(hex?: string | null) {
  if (!hex) return INK;
  const parsed = parseHexRgb(hex);
  if (!parsed) return INK;
  return rgb(parsed.r / 255, parsed.g / 255, parsed.b / 255);
}

const SEVERITY_WEIGHT: Record<string, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

/**
 * Standard Helvetica/Courier fonts only encode WinAnsi. Normalize common Unicode symbols
 * and strip unsupported glyphs cleanly so PDF generation never throws on international text.
 */
export function sanitizePdfText(raw: string | null | undefined): string {
  if (!raw) return "";
  return (
    raw
      .replace(/[\u2018\u2019]/g, "'")
      .replace(/[\u201C\u201D]/g, '"')
      .replace(/[\u2013\u2014]/g, "-")
      .replace(/\u2192/g, "->")
      .replace(/\u2022/g, "*")
      .replace(/\u00B7/g, ".")
      .replace(/\r?\n+/g, " ")
      .replace(/\s+/g, " ")
      // Replace remaining characters outside printable ASCII + Latin-1 WinAnsi subset
      .replace(/[^\u0020-\u007E\u00A0-\u00FF]/g, "?")
      .trim()
  );
}

function wrapLines(
  text: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = sanitizePdfText(text);
  if (!safe) return [""];
  const words = safe.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current) {
      lines.push(current);
      current = "";
    }

    // Break very long URLs/selectors cleanly across lines
    if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
      let chunk = "";
      for (const ch of word) {
        const next = chunk + ch;
        if (font.widthOfTextAtSize(next, fontSize) <= maxWidth) {
          chunk = next;
        } else {
          if (chunk) lines.push(chunk);
          chunk = ch;
        }
      }
      current = chunk;
    } else {
      current = word;
    }
  }

  if (current) lines.push(current);
  return lines.length > 0 ? lines : [""];
}

class LedgerPdfCursor {
  doc: PDFDocument;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  fontMono: PDFFont;
  pages: PDFPage[] = [];
  page!: PDFPage;
  y = TOP_Y;
  targetHost: string;
  headerPrefix: string;
  footerPrefix: string;
  accentColor: ReturnType<typeof rgb>;

  constructor(
    doc: PDFDocument,
    fontRegular: PDFFont,
    fontBold: PDFFont,
    fontMono: PDFFont,
    targetHost: string,
    opts?: {
      headerPrefix?: string;
      footerPrefix?: string;
      accentColor?: ReturnType<typeof rgb>;
    }
  ) {
    this.doc = doc;
    this.fontRegular = fontRegular;
    this.fontBold = fontBold;
    this.fontMono = fontMono;
    this.targetHost = targetHost;
    this.headerPrefix = opts?.headerPrefix ?? "WEBINSPECT AI // INSPECTION LEDGER";
    this.footerPrefix = opts?.footerPrefix ?? "Archival B&W Ledger Export";
    this.accentColor = opts?.accentColor ?? INK;
    this.newPage();
  }

  newPage(sectionBanner?: string) {
    this.page = this.doc.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
    this.pages.push(this.page);
    this.page.drawRectangle({
      x: 0,
      y: PAGE_HEIGHT - 4,
      width: PAGE_WIDTH,
      height: 4,
      color: this.accentColor,
    });
    this.y = PAGE_HEIGHT - 38;

    this.page.drawText(sanitizePdfText(`${this.headerPrefix} - ${this.targetHost}`), {
      x: MARGIN_X,
      y: this.y,
      size: 7.5,
      font: this.fontMono,
      color: MUTED,
    });
    if (sectionBanner) {
      const label = sanitizePdfText(sectionBanner);
      const w = this.fontMono.widthOfTextAtSize(label, 7.5);
      this.page.drawText(label, {
        x: PAGE_WIDTH - MARGIN_X - w,
        y: this.y,
        size: 7.5,
        font: this.fontMono,
        color: MUTED,
      });
    }

    this.y -= 8;
    this.drawRule(1.0);
    this.y -= 18;
  }

  ensureSpace(neededHeight: number, sectionBanner?: string) {
    if (this.y - neededHeight < BOTTOM_Y) {
      this.newPage(sectionBanner);
    }
  }

  drawRule(thickness = 0.6) {
    this.page.drawLine({
      start: { x: MARGIN_X, y: this.y },
      end: { x: PAGE_WIDTH - MARGIN_X, y: this.y },
      thickness,
      color: RULE,
    });
  }

  drawSectionTitle(kicker: string, title: string) {
    this.ensureSpace(46);
    this.page.drawText(sanitizePdfText(kicker), {
      x: MARGIN_X,
      y: this.y,
      size: 8,
      font: this.fontMono,
      color: MUTED,
    });
    this.y -= 15;
    this.page.drawText(sanitizePdfText(title), {
      x: MARGIN_X,
      y: this.y,
      size: 15,
      font: this.fontBold,
      color: INK,
    });
    this.y -= 8;
    this.drawRule(1.2);
    this.y -= 14;
  }

  drawParagraph(
    text: string,
    opts?: {
      font?: PDFFont;
      size?: number;
      color?: ReturnType<typeof rgb>;
      indent?: number;
      lineHeight?: number;
      sectionBanner?: string;
    }
  ) {
    const font = opts?.font ?? this.fontRegular;
    const size = opts?.size ?? 9.5;
    const lineHeight = opts?.lineHeight ?? size + 4;
    const indent = opts?.indent ?? 0;
    const lines = wrapLines(text, font, size, CONTENT_WIDTH - indent);

    for (const line of lines) {
      this.ensureSpace(lineHeight + 4, opts?.sectionBanner);
      this.page.drawText(line, {
        x: MARGIN_X + indent,
        y: this.y,
        size,
        font,
        color: opts?.color ?? INK,
      });
      this.y -= lineHeight;
    }
  }

  drawKeyValueRow(label: string, value: string, sectionBanner?: string) {
    const labelW = 148;
    const valueLines = wrapLines(
      value,
      this.fontRegular,
      9,
      CONTENT_WIDTH - labelW - 8
    );
    const height = Math.max(16, valueLines.length * 12 + 4);
    this.ensureSpace(height, sectionBanner);

    this.page.drawText(sanitizePdfText(label), {
      x: MARGIN_X,
      y: this.y,
      size: 8.5,
      font: this.fontMono,
      color: MUTED,
    });

    let lineY = this.y;
    for (const line of valueLines) {
      this.page.drawText(line, {
        x: MARGIN_X + labelW,
        y: lineY,
        size: 9,
        font: this.fontRegular,
        color: INK,
      });
      lineY -= 12;
    }

    this.y -= valueLines.length * 12 + 3;
  }

  finalizeFooters(generatedLabel: string) {
    const total = this.pages.length;
    this.pages.forEach((p, idx) => {
      p.drawLine({
        start: { x: MARGIN_X, y: 34 },
        end: { x: PAGE_WIDTH - MARGIN_X, y: 34 },
        thickness: 0.6,
        color: RULE,
      });
      p.drawText(sanitizePdfText(`${this.footerPrefix} - ${generatedLabel}`), {
        x: MARGIN_X,
        y: 22,
        size: 7.5,
        font: this.fontMono,
        color: MUTED,
      });
      const pageNum = `Page ${idx + 1} of ${total}`;
      const numWidth = this.fontMono.widthOfTextAtSize(pageNum, 7.5);
      p.drawText(pageNum, {
        x: PAGE_WIDTH - MARGIN_X - numWidth,
        y: 22,
        size: 7.5,
        font: this.fontMono,
        color: INK,
      });
    });
  }
}

export async function generateInspectionPdfBytes(
  input: InspectionPdfInput
): Promise<Uint8Array> {
  const { audit, runSummary, performanceMetrics } = input;
  const doc = await PDFDocument.create();
  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await doc.embedFont(StandardFonts.Courier);

  let hostLabel = runSummary.targetUrl;
  try {
    hostLabel = new URL(runSummary.targetUrl).hostname;
  } catch {
    // Fallback to raw target URL string
  }

  const branding = input.branding ?? null;
  const isBrandedMode = Boolean(branding || input.template || input.sections);
  const template = normalizeReportTemplate(input.template ?? branding?.defaultTemplate);
  const activeSections = isBrandedMode
    ? normalizeReportSections(input.sections ?? branding?.sectionOrder, template)
    : null;

  const agencyLabel = branding?.agencyName?.trim() || "WebInspect AI";
  const accentColor = branding ? hexToPdfColor(branding.accentHex) : INK;

  doc.setTitle(
    `${sanitizePdfText(agencyLabel)} Report - ${sanitizePdfText(hostLabel)}`
  );
  doc.setSubject("Website Audit, Scoring Breakdown, Fix First Plan & Evidence");
  doc.setCreator(sanitizePdfText(agencyLabel));

  let embeddedLogo: PDFImage | null = null;
  if (input.logoPngBytes && input.logoPngBytes.length > 0) {
    try {
      embeddedLogo = await doc.embedPng(input.logoPngBytes);
    } catch {
      embeddedLogo = null;
    }
  }

  const generatedIso = input.generatedAtIso ?? new Date().toISOString();
  const cur = new LedgerPdfCursor(doc, fontRegular, fontBold, fontMono, hostLabel, {
    headerPrefix: branding
      ? `${branding.agencyName.toUpperCase()} // BRANDED DOSSIER`
      : undefined,
    footerPrefix: branding ? branding.footerText.slice(0, 72) : undefined,
    accentColor,
  });

  // =========================================================================
  // PAGE 1: COVER SHEET & EXECUTIVE SUMMARY
  // =========================================================================
  if (!activeSections || activeSections.includes("cover")) {
    cur.y -= 10;
    if (embeddedLogo) {
      const scaled = embeddedLogo.scaleToFit(96, 28);
      cur.page.drawImage(embeddedLogo, {
        x: MARGIN_X,
        y: cur.y - scaled.height + 8,
        width: scaled.width,
        height: scaled.height,
      });
      cur.y -= scaled.height + 6;
    }

    const coverKicker = branding
      ? `${branding.agencyName.toUpperCase()} // ${TEMPLATE_METADATA[template].label.toUpperCase()} (${branding.accentHex} AA ${branding.contrastOnPaper}:1)`
      : "INSPECTION LEDGER // AUDIT DOSSIER";
    cur.page.drawText(sanitizePdfText(coverKicker), {
      x: MARGIN_X,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: branding ? accentColor : MUTED,
    });
    cur.y -= 18;

    if (branding?.coverHeadline) {
      cur.page.drawText(sanitizePdfText(branding.coverHeadline), {
        x: MARGIN_X,
        y: cur.y,
        size: 13,
        font: fontBold,
        color: INK,
      });
      cur.y -= 20;
    }

    const titleLines = wrapLines(runSummary.targetUrl, fontBold, 20, CONTENT_WIDTH);
    for (const tl of titleLines) {
      cur.page.drawText(tl, {
        x: MARGIN_X,
        y: cur.y,
        size: 20,
        font: fontBold,
        color: INK,
      });
      cur.y -= 24;
    }

    cur.y -= 6;
    const scoreBoxHeight = 68;
    cur.page.drawRectangle({
      x: MARGIN_X,
      y: cur.y - scoreBoxHeight,
      width: CONTENT_WIDTH,
      height: scoreBoxHeight,
      color: HEADER_FILL,
      borderColor: accentColor,
      borderWidth: branding ? 1.5 : 1,
    });

    const scoreStr =
      runSummary.overallScore !== null
        ? `${runSummary.overallScore} / 100`
        : "UNMEASURED";
    cur.page.drawText("OVERALL SITE CORE SCORE", {
      x: MARGIN_X + 14,
      y: cur.y - 20,
      size: 8,
      font: fontMono,
      color: MUTED,
    });
    cur.page.drawText(scoreStr, {
      x: MARGIN_X + 14,
      y: cur.y - 46,
      size: 22,
      font: fontBold,
      color: INK,
    });

    const openFindingsCount = runSummary.findings.filter(
      (f) => f.status !== "fixed" && f.status !== "ignored"
    ).length;
    cur.page.drawText(`Pages Crawled: ${audit.pages_crawled} / ${audit.max_pages}`, {
      x: MARGIN_X + 250,
      y: cur.y - 22,
      size: 9.5,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(`Open Findings: ${openFindingsCount}`, {
      x: MARGIN_X + 250,
      y: cur.y - 38,
      size: 9.5,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(
      sanitizePdfText(
        `Status: ${audit.status.toUpperCase()} (${audit.scoring_version})`
      ),
      {
        x: MARGIN_X + 250,
        y: cur.y - 54,
        size: 9,
        font: fontMono,
        color: MUTED,
      }
    );
    cur.y -= scoreBoxHeight + 18;

    cur.drawKeyValueRow("Audit ID", audit.id, "COVER");
    cur.drawKeyValueRow("Template", TEMPLATE_METADATA[template].label, "COVER");
    cur.drawKeyValueRow("Scoring Version", audit.scoring_version, "COVER");
    cur.drawKeyValueRow("Lighthouse Engine", audit.lighthouse_version, "COVER");
    cur.drawKeyValueRow("Crawl Depth Limit", String(audit.max_depth), "COVER");
    cur.drawKeyValueRow("Completed At", audit.completed_at ?? generatedIso, "COVER");
    if (branding?.customDomain && branding.domainVerifiedAt) {
      cur.drawKeyValueRow("Portal Domain", branding.customDomain, "COVER");
    }
    if (audit.site_blocker_reason) {
      cur.drawKeyValueRow("Site Blocker Cap", audit.site_blocker_reason, "COVER");
    }
    cur.y -= 10;
  }

  const openFindingsCount = runSummary.findings.filter(
    (f) => f.status !== "fixed" && f.status !== "ignored"
  ).length;

  if (!activeSections || activeSections.includes("executive_summary")) {
    if (input.includeAiSummary !== false && input.executiveSummary) {
      cur.drawSectionTitle("GROUNDED SYNTHESIS", "Executive Summary (AI explanation)");
      cur.drawParagraph("Strengths confirmed by stored scores:", {
        font: fontBold,
        size: 9.5,
        sectionBanner: "COVER",
      });
      for (const s of input.executiveSummary.strengths) {
        cur.drawParagraph(`* ${s.point} [${s.evidenceRef}]`, {
          size: 9,
          indent: 8,
          sectionBanner: "COVER",
        });
      }
      if (input.executiveSummary.topRisks.length > 0) {
        cur.y -= 4;
        cur.drawParagraph("Top measured risks:", {
          font: fontBold,
          size: 9.5,
          sectionBanner: "COVER",
        });
        for (const r of input.executiveSummary.topRisks) {
          cur.drawParagraph(`* ${r.risk} [${r.evidenceRef}]`, {
            size: 9,
            indent: 8,
            sectionBanner: "COVER",
          });
        }
      }
      cur.y -= 4;
      cur.drawParagraph(`Scope & uncertainty: ${input.executiveSummary.uncertainty}`, {
        size: 8.5,
        color: MUTED,
        sectionBanner: "COVER",
      });
    } else {
      cur.drawSectionTitle("MEASURED SUMMARY", "Audit Snapshot");
      cur.drawParagraph(
        `Inspected ${audit.pages_crawled} page(s) on ${runSummary.targetUrl}. Recorded ${openFindingsCount} open finding(s) across automated SEO, Accessibility, Images, Links, Content, and Security Hygiene analyzers.`,
        { size: 9.5, sectionBanner: "COVER" }
      );
    }
  }

  if (
    activeSections &&
    (activeSections.includes("progress_delta") || template === "progress") &&
    input.comparisonSummary
  ) {
    cur.y -= 8;
    cur.drawSectionTitle("RETAINER PROGRESS", "Baseline vs Current Audit Comparison");
    const deltaSign =
      input.comparisonSummary.overallDelta !== null &&
      input.comparisonSummary.overallDelta > 0
        ? "+"
        : "";
    cur.drawKeyValueRow(
      "Baseline Score",
      input.comparisonSummary.baselineScore !== null
        ? `${input.comparisonSummary.baselineScore} / 100 (${input.comparisonSummary.baselineAuditId.slice(0, 8)})`
        : "Not measured",
      "PROGRESS"
    );
    cur.drawKeyValueRow(
      "Overall Score Change",
      input.comparisonSummary.overallDelta !== null
        ? `${deltaSign}${input.comparisonSummary.overallDelta} pts`
        : "Unmeasured baseline delta",
      "PROGRESS"
    );
    cur.drawKeyValueRow(
      "Resolved / New Issues",
      `${input.comparisonSummary.resolvedCount} resolved | ${input.comparisonSummary.introducedCount} introduced`,
      "PROGRESS"
    );
  }

  // =========================================================================
  // PAGE 2: CATEGORY SCORES, CWV & SCORING METHOD
  // =========================================================================
  cur.newPage("SCORES & METHOD");
  cur.drawSectionTitle("SECTION 01", "Weighted Category Scores & Method");

  // Table header
  cur.page.drawRectangle({
    x: MARGIN_X,
    y: cur.y - 16,
    width: CONTENT_WIDTH,
    height: 18,
    color: HEADER_FILL,
    borderColor: INK,
    borderWidth: 0.7,
  });

  const cols = [
    { label: "CATEGORY", x: MARGIN_X + 6 },
    { label: "WEIGHT", x: MARGIN_X + 165 },
    { label: "STATUS", x: MARGIN_X + 215 },
    { label: "SCORE", x: MARGIN_X + 292 },
    { label: "CRIT", x: MARGIN_X + 350 },
    { label: "HIGH", x: MARGIN_X + 392 },
    { label: "MED", x: MARGIN_X + 434 },
    { label: "LOW", x: MARGIN_X + 474 },
  ];
  for (const col of cols) {
    cur.page.drawText(col.label, {
      x: col.x,
      y: cur.y - 11,
      size: 7.5,
      font: fontMono,
      color: INK,
    });
  }
  cur.y -= 24;

  for (const cat of runSummary.categories) {
    cur.ensureSpace(20, "SCORES & METHOD");
    cur.page.drawText(sanitizePdfText(cat.label), {
      x: MARGIN_X + 6,
      y: cur.y,
      size: 9,
      font: fontBold,
      color: INK,
    });
    cur.page.drawText(`${cat.weight}%`, {
      x: MARGIN_X + 165,
      y: cur.y,
      size: 9,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(cat.status === "measured" ? "measured" : "not measured", {
      x: MARGIN_X + 215,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: MUTED,
    });
    cur.page.drawText(cat.score !== null ? String(cat.score) : "--", {
      x: MARGIN_X + 292,
      y: cur.y,
      size: 9,
      font: fontBold,
      color: INK,
    });
    cur.page.drawText(String(cat.findingCounts.critical), {
      x: MARGIN_X + 350,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(String(cat.findingCounts.high), {
      x: MARGIN_X + 392,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(String(cat.findingCounts.medium), {
      x: MARGIN_X + 434,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: INK,
    });
    cur.page.drawText(String(cat.findingCounts.low), {
      x: MARGIN_X + 474,
      y: cur.y,
      size: 8.5,
      font: fontMono,
      color: INK,
    });
    cur.y -= 8;
    cur.drawRule(0.4);
    cur.y -= 13;
  }

  cur.y -= 6;
  cur.drawParagraph("Scoring Formula & Deterministic Method", {
    font: fontBold,
    size: 10.5,
    sectionBanner: "SCORES & METHOD",
  });
  cur.drawParagraph(
    "Category Score = max(0, 100 - sum(severity penalty x share of pages affected)). Severity penalties: Critical = 40, High = 20, Medium = 10, Low = 4. Security Hygiene is informational only (0 weight).",
    { size: 9, sectionBanner: "SCORES & METHOD" }
  );
  cur.drawParagraph(
    "Overall Health Weights: Technical SEO 25%, Performance (Lighthouse Lab) 25%, Accessibility 20%, Broken Links 10%, Images 10%, Content 10%. If a site-wide blocker exists, score is capped at 50. Unmeasured categories are excluded and remaining measured weights are re-normalized proportionally.",
    { size: 9, sectionBanner: "SCORES & METHOD" }
  );
  cur.drawParagraph(
    "Fix First Priority = (severity penalty x affected reach (0-1) x confidence (1.0 / 0.7 / 0.4)) / effort (1 / 2 / 3). Re-ranking avoids invented point gains.",
    { size: 9, sectionBanner: "SCORES & METHOD" }
  );

  if (performanceMetrics.length > 0) {
    cur.y -= 8;
    cur.drawParagraph("Measured Core Web Vitals (Lab vs Field Telemetry)", {
      font: fontBold,
      size: 10,
      sectionBanner: "SCORES & METHOD",
    });
    for (const pm of performanceMetrics.slice(0, 6)) {
      const labSummary = [
        `${pm.strategy.toUpperCase()} ${pm.target_url}`,
        `LH=${pm.performance_score ?? "--"}`,
        `LCP=${pm.lab_lcp_ms ? `${Math.round(pm.lab_lcp_ms)}ms` : "--"}`,
        `CLS=${pm.lab_cls !== null ? pm.lab_cls.toFixed(3) : "--"}`,
        `TBT=${pm.lab_tbt_ms !== null ? `${Math.round(pm.lab_tbt_ms)}ms` : "--"}`,
        `Field=${pm.field_available ? "CrUX available" : "lab only"}`,
      ].join(" | ");
      cur.drawParagraph(labSummary, {
        font: fontMono,
        size: 8,
        indent: 4,
        sectionBanner: "SCORES & METHOD",
      });
    }
  }

  // =========================================================================
  // PAGE 3: FIX FIRST PRIORITY QUEUE
  // =========================================================================
  cur.newPage("FIX FIRST");
  cur.drawSectionTitle("SECTION 02", "Fix First Priority Queue");

  const openScored = runSummary.findings.filter(
    (f) => f.isScored && f.status !== "fixed" && f.status !== "ignored"
  );
  const fixGroups = new Map<
    string,
    {
      ruleId: string;
      category: string;
      severity: string;
      effort: string;
      pages: Set<string>;
      sampleHowToFix: string;
    }
  >();

  for (const f of openScored) {
    const existing = fixGroups.get(f.ruleId);
    if (existing) {
      existing.pages.add(f.pageUrl);
    } else {
      fixGroups.set(f.ruleId, {
        ruleId: f.ruleId,
        category: f.category,
        severity: f.severity,
        effort: f.effort,
        pages: new Set([f.pageUrl]),
        sampleHowToFix: f.howToFix,
      });
    }
  }

  const rankedFixFirst = Array.from(fixGroups.values()).sort((a, b) => {
    const sevDiff =
      (SEVERITY_WEIGHT[b.severity] ?? 0) - (SEVERITY_WEIGHT[a.severity] ?? 0);
    if (sevDiff !== 0) return sevDiff;
    return b.pages.size - a.pages.size;
  });

  if (rankedFixFirst.length === 0) {
    cur.drawParagraph("No open scored defects detected in this inspection run.", {
      size: 10,
      sectionBanner: "FIX FIRST",
    });
  } else {
    rankedFixFirst.slice(0, 15).forEach((item, idx) => {
      const meta = getRuleMeta(item.ruleId);
      cur.ensureSpace(44, "FIX FIRST");
      cur.drawParagraph(`#${idx + 1} [${item.ruleId}] ${meta?.title ?? item.ruleId}`, {
        font: fontBold,
        size: 10,
        sectionBanner: "FIX FIRST",
      });
      cur.drawParagraph(
        `Severity: ${item.severity.toUpperCase()} | Effort: ${item.effort} | Affected pages: ${item.pages.size} | Category: ${item.category}`,
        {
          font: fontMono,
          size: 8,
          color: MUTED,
          indent: 12,
          sectionBanner: "FIX FIRST",
        }
      );
      cur.drawParagraph(`Action: ${item.sampleHowToFix}`, {
        size: 9,
        indent: 12,
        sectionBanner: "FIX FIRST",
      });
      cur.y -= 4;
    });
  }

  // =========================================================================
  // PAGE 4+: FINDINGS WITH COMPLETE EVIDENCE
  // =========================================================================
  cur.newPage("FINDINGS & EVIDENCE");
  cur.drawSectionTitle("SECTION 03", "Findings with Evidence Ledger");

  const findingsToPrint = runSummary.findings.slice(0, 40);
  if (findingsToPrint.length === 0) {
    cur.drawParagraph("No findings recorded.", {
      size: 9.5,
      sectionBanner: "FINDINGS & EVIDENCE",
    });
  } else {
    findingsToPrint.forEach((f, idx) => {
      const meta = getRuleMeta(f.ruleId);
      cur.ensureSpace(64, "FINDINGS & EVIDENCE");
      cur.drawParagraph(
        `${idx + 1}. [${f.ruleId}] ${meta?.title ?? f.ruleId} (${f.severity.toUpperCase()} / ${(f.status ?? "open").toUpperCase()})`,
        {
          font: fontBold,
          size: 9.5,
          sectionBanner: "FINDINGS & EVIDENCE",
        }
      );
      cur.drawParagraph(`URL: ${f.pageUrl} | Selector: ${f.selector}`, {
        font: fontMono,
        size: 8,
        color: MUTED,
        indent: 10,
        sectionBanner: "FINDINGS & EVIDENCE",
      });
      cur.drawParagraph(`Evidence: ${f.evidence}`, {
        size: 8.5,
        indent: 10,
        sectionBanner: "FINDINGS & EVIDENCE",
      });
      if (f.snippet) {
        cur.drawParagraph(`Snippet: ${f.snippet.slice(0, 220)}`, {
          font: fontMono,
          size: 7.5,
          color: MUTED,
          indent: 10,
          sectionBanner: "FINDINGS & EVIDENCE",
        });
      }
      cur.drawParagraph(`How to fix: ${f.howToFix}`, {
        size: 8.5,
        indent: 10,
        sectionBanner: "FINDINGS & EVIDENCE",
      });
      cur.y -= 5;
      cur.drawRule(0.35);
      cur.y -= 8;
    });

    if (runSummary.findings.length > findingsToPrint.length) {
      cur.drawParagraph(
        `Showing first ${findingsToPrint.length} of ${runSummary.findings.length} total findings. Export CSV or inspect live workspace for all locations.`,
        {
          font: fontMono,
          size: 8,
          color: MUTED,
          sectionBanner: "FINDINGS & EVIDENCE",
        }
      );
    }
  }

  // =========================================================================
  // FINAL PAGE: LIMITATIONS & MANUAL REVIEW CHECKLIST
  // =========================================================================
  cur.newPage("LIMITATIONS");
  cur.drawSectionTitle("SECTION 04", "Audit Scope, Limitations & Manual Review");

  const unmeasuredNames = runSummary.categories
    .filter((c) => c.status === "not_measured")
    .map((c) => `${c.label}${c.notMeasuredReason ? ` (${c.notMeasuredReason})` : ""}`);

  cur.drawParagraph(
    `1. Crawl Boundaries: Inspected up to ${audit.max_pages} URL(s) and depth ${audit.max_depth}. Crawled ${audit.pages_crawled} page(s); ${audit.pages_blocked} URL(s) blocked or skipped due to robots/bot rules or access controls.`,
    { size: 9, sectionBanner: "LIMITATIONS" }
  );
  cur.drawParagraph(
    unmeasuredNames.length > 0
      ? `2. Telemetry Coverage: Unmeasured categories in this run -> ${unmeasuredNames.join("; ")}. Remaining weights are normalized proportionally.`
      : "2. Telemetry Coverage: All six weighted inspection categories completed measurement.",
    { size: 9, sectionBanner: "LIMITATIONS" }
  );
  cur.drawParagraph(
    "3. Lab vs Field Data: Lighthouse lab metrics (LCP, CLS, TBT, FCP, Speed Index) run in controlled emulation and are never presented as real-user CrUX field telemetry unless field availability is explicitly confirmed.",
    { size: 9, sectionBanner: "LIMITATIONS" }
  );
  cur.drawParagraph(
    "4. Automated Accessibility Scope: Automated checks (axe-core + DOM checks) do not certify full WCAG conformance. Manual verification is still required for keyboard navigation traps, logical focus order, meaningful alt-text context, and screen reader announcements.",
    { size: 9, sectionBanner: "LIMITATIONS" }
  );
  cur.drawParagraph(
    '5. Grounded AI & Security Hygiene: Passive HTTP security header checks are informational only (not scored, no active probing). Any AI explanation or fix draft is marked "draft - review" and must be verified by an engineer before deployment.',
    { size: 9, sectionBanner: "LIMITATIONS" }
  );
  if (branding?.customMethodNote) {
    cur.drawParagraph(`6. Agency Method Disclosure: ${branding.customMethodNote}`, {
      size: 9,
      sectionBanner: "LIMITATIONS",
    });
  }

  cur.finalizeFooters(generatedIso);
  return doc.save();
}
