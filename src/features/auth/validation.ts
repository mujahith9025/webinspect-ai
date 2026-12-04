import { z } from "zod";

export const MagicLinkSchema = z.object({
  email: z
    .string()
    .trim()
    .email("Enter a valid email address (for example, auditor@example.com).")
    .max(254),
});

export function sanitizeNextPath(raw: string | null | undefined): string {
  if (!raw) return "/projects";
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/projects";
  }
  return trimmed;
}
