import { z } from "zod";
import { validatePublicUrlInput } from "@/lib/microcopy";

export const CreateProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Enter a project label (1–120 characters).")
    .max(120, "Project label must be 120 characters or fewer.")
    .optional(),
  url: z.string().trim().min(1, "Enter a public website URL."),
  orgId: z.string().uuid().optional().nullable(),
  folderId: z.string().uuid().optional().nullable(),
  tags: z.array(z.string().trim().min(1).max(32)).max(12).optional(),
});

export const RenameProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Project name cannot be empty.")
    .max(120, "Project name must be 120 characters or fewer."),
});

export function normalizeProjectOrigin(rawUrl: string):
  | {
      ok: true;
      origin: string;
      normalizedHost: string;
      defaultName: string;
    }
  | {
      ok: false;
      code: string;
      happened: string;
      nextAction: string;
    } {
  const checked = validatePublicUrlInput(rawUrl);
  if (!checked.ok) {
    return {
      ok: false,
      code: checked.notice.code,
      happened: checked.notice.happened,
      nextAction: checked.notice.nextAction,
    };
  }

  const parsed = new URL(checked.normalizedUrl);
  const origin = `${parsed.protocol}//${parsed.host}`;
  return {
    ok: true,
    origin,
    normalizedHost: parsed.hostname.toLowerCase(),
    defaultName: parsed.hostname.toLowerCase(),
  };
}

export interface ProjectAuditRow {
  id: string;
  target_url: string;
  status: string;
  progress: number;
  scoring_version: string;
  lighthouse_version: string;
  is_guest: boolean;
  max_pages: number;
  overall_score: number | null;
  created_at: string;
}

export interface ProjectWithAudits {
  id: string;
  name: string;
  origin: string;
  normalized_host: string;
  last_audited_at: string | null;
  created_at: string;
  audits: ProjectAuditRow[];
}
