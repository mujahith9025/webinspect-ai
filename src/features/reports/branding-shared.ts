import { z } from "zod";
import {
  DEFAULT_TEMPLATE_SECTIONS,
  normalizeReportSections,
  normalizeReportTemplate,
  type ReportSectionId,
  type ReportTemplateId,
} from "./templates";

export const LEDGER_PAPER_HEX = "#F4F3EE";
export const LEDGER_INK_HEX = "#16181A";

export interface BrandContrastCheck {
  accentHex: string;
  contrastOnPaper: number;
  contrastOnInk: number;
  contrastWhiteOnAccent: number;
  aaTextOnPaper: boolean;
  aaLargeUiOnPaper: boolean;
  aaWhiteTextOnAccent: boolean;
  suggestedHex: string | null;
}

export interface AgencyBrandProfile {
  orgId: string | null;
  agencyName: string;
  logoStoragePath: string | null;
  accentHex: string;
  contrastOnPaper: number;
  contrastOnInk: number;
  coverHeadline: string;
  footerText: string;
  customMethodNote: string | null;
  defaultTemplate: ReportTemplateId;
  sectionOrder: ReportSectionId[];
  customDomain: string | null;
  domainVerificationToken: string | null;
  domainVerifiedAt: string | null;
}

export const UpsertBrandingSchema = z.object({
  agencyName: z.string().trim().min(2).max(120),
  accentHex: z
    .string()
    .trim()
    .regex(/^#[0-9A-Fa-f]{6}$/, "Accent colour must be a 6-digit hex code."),
  coverHeadline: z.string().trim().min(2).max(160),
  footerText: z.string().trim().min(2).max(240),
  customMethodNote: z.string().trim().max(600).optional().nullable(),
  defaultTemplate: z.enum(["executive", "developer", "progress"]).default("executive"),
  sectionOrder: z.array(z.string()).max(12).optional(),
  customDomain: z.string().trim().max(253).optional().nullable(),
});

export function buildDefaultBrandProfile(
  orgId: string | null = null,
  orgName?: string | null
): AgencyBrandProfile {
  return {
    orgId,
    agencyName: orgName?.trim() || "WebInspect AI",
    logoStoragePath: null,
    accentHex: "#B92F18",
    contrastOnPaper: 5.29,
    contrastOnInk: 5.29,
    coverHeadline: "Technical Website Inspection Dossier",
    footerText:
      "Prepared with deterministic inspection evidence and mandatory methodology disclosure.",
    customMethodNote: null,
    defaultTemplate: "executive",
    sectionOrder: [...DEFAULT_TEMPLATE_SECTIONS.executive],
    customDomain: null,
    domainVerificationToken: null,
    domainVerifiedAt: null,
  };
}

export function parseHexRgb(hex: string): { r: number; g: number; b: number } | null {
  const m = /^#([0-9A-Fa-f]{6})$/.exec(hex.trim());
  if (!m) return null;
  const val = m[1];
  return {
    r: Number.parseInt(val.slice(0, 2), 16),
    g: Number.parseInt(val.slice(2, 4), 16),
    b: Number.parseInt(val.slice(4, 6), 16),
  };
}

function toLinearChannel(c: number): number {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

export function relativeLuminance(hex: string): number {
  const rgb = parseHexRgb(hex);
  if (!rgb) return 0;
  return (
    0.2126 * toLinearChannel(rgb.r) +
    0.7152 * toLinearChannel(rgb.g) +
    0.0722 * toLinearChannel(rgb.b)
  );
}

export function computeContrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return Math.round(((bright + 0.05) / (dark + 0.05)) * 100) / 100;
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

/**
 * Computes WCAG 2.2 AA contrast ratios for an agency accent hex against Paper (#F4F3EE)
 * and Ink (#16181A), plus suggests a darkened compliant shade when contrast fails < 4.5:1.
 */
export function evaluateBrandAccentContrast(rawHex: string): BrandContrastCheck {
  const parsed = parseHexRgb(rawHex);
  const accentHex = parsed ? rgbToHex(parsed.r, parsed.g, parsed.b) : "#B92F18";

  const contrastOnPaper = computeContrastRatio(accentHex, LEDGER_PAPER_HEX);
  const contrastOnInk = computeContrastRatio(accentHex, LEDGER_INK_HEX);
  const contrastWhiteOnAccent = computeContrastRatio(accentHex, LEDGER_PAPER_HEX);

  const aaTextOnPaper = contrastOnPaper >= 4.5;
  const aaLargeUiOnPaper = contrastOnPaper >= 3.0;
  const aaWhiteTextOnAccent = contrastWhiteOnAccent >= 4.5;

  let suggestedHex: string | null = null;
  if (!aaTextOnPaper && parsed) {
    for (let step = 0.92; step >= 0.15; step -= 0.05) {
      const candidate = rgbToHex(parsed.r * step, parsed.g * step, parsed.b * step);
      if (computeContrastRatio(candidate, LEDGER_PAPER_HEX) >= 4.6) {
        suggestedHex = candidate;
        break;
      }
    }
    if (!suggestedHex) suggestedHex = "#16181A";
  }

  return {
    accentHex,
    contrastOnPaper,
    contrastOnInk,
    contrastWhiteOnAccent,
    aaTextOnPaper,
    aaLargeUiOnPaper,
    aaWhiteTextOnAccent,
    suggestedHex,
  };
}

/**
 * Strips scripts, event handlers, foreignObject, and external URLs from uploaded SVG marks.
 */
export function sanitizeAgencySvg(rawSvg: string):
  | {
      ok: true;
      cleanedSvg: string;
    }
  | {
      ok: false;
      reason: string;
    } {
  const trimmed = rawSvg.trim();
  if (!trimmed || !/<svg[\s>]/i.test(trimmed) || !/<\/svg>/i.test(trimmed)) {
    return { ok: false, reason: "File must contain a valid root <svg> element." };
  }
  if (trimmed.length > 200_000) {
    return { ok: false, reason: "SVG logo exceeds maximum 200 KB size." };
  }

  const cleaned = trimmed
    .replace(/<\?xml[\s\S]*?\?>/gi, "")
    .replace(/<!DOCTYPE[\s\S]*?>/gi, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "")
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, "")
    .replace(/<object[\s\S]*?<\/object>/gi, "")
    .replace(/<embed[^>]*>/gi, "")
    .replace(/<image[^>]*>/gi, "")
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
    .replace(
      /(?:href|xlink:href)\s*=\s*(?:"\s*(?:javascript:|data:text\/html|https?:\/\/)[^"]*"|'\s*(?:javascript:|data:text\/html|https?:\/\/)[^']*')/gi,
      ""
    );

  if (!/<svg[\s>]/i.test(cleaned)) {
    return { ok: false, reason: "Sanitized SVG is empty." };
  }

  return { ok: true, cleanedSvg: cleaned };
}

export function normalizeCustomDomainHost(
  raw: string | null | undefined
): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
  if (!cleaned) return null;
  if (
    cleaned === "localhost" ||
    cleaned.endsWith(".localhost") ||
    cleaned.endsWith(".local") ||
    /^\d+\.\d+\.\d+\.\d+$/.test(cleaned)
  ) {
    return null;
  }
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function mapBrandingRow(
  row: Record<string, unknown>,
  fallbackOrgName?: string | null
): AgencyBrandProfile {
  const template = normalizeReportTemplate(row.default_template);
  const accentHex =
    typeof row.accent_hex === "string" && /^#[0-9A-Fa-f]{6}$/.test(row.accent_hex)
      ? row.accent_hex.toUpperCase()
      : "#B92F18";

  return {
    orgId: (row.org_id as string | null) ?? null,
    agencyName:
      (typeof row.agency_name === "string" && row.agency_name.trim()) ||
      fallbackOrgName ||
      "WebInspect AI",
    logoStoragePath: (row.logo_storage_path as string | null) ?? null,
    accentHex,
    contrastOnPaper: Number(
      row.contrast_on_paper ?? computeContrastRatio(accentHex, LEDGER_PAPER_HEX)
    ),
    contrastOnInk: Number(
      row.contrast_on_ink ?? computeContrastRatio(accentHex, LEDGER_INK_HEX)
    ),
    coverHeadline:
      (typeof row.cover_headline === "string" && row.cover_headline.trim()) ||
      "Technical Website Inspection Dossier",
    footerText:
      (typeof row.footer_text === "string" && row.footer_text.trim()) ||
      "Prepared with deterministic inspection evidence and mandatory methodology disclosure.",
    customMethodNote: (row.custom_method_note as string | null) ?? null,
    defaultTemplate: template,
    sectionOrder: normalizeReportSections(row.section_order, template),
    customDomain: (row.custom_domain as string | null) ?? null,
    domainVerificationToken: (row.domain_verification_token as string | null) ?? null,
    domainVerifiedAt: (row.domain_verified_at as string | null) ?? null,
  };
}
