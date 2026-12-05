import { z } from "zod";

export const ASK_PROMPT_VERSION = "ask_v1" as const;
export const MISSING_DATA_PHRASE = "the audit does not show this" as const;

export const ASK_DAILY_QUOTAS = {
  memberEnquiries: 20,
  guestEnquiries: 4,
  dailyGlobalBudgetUsd: 5.0,
} as const;

export const ASK_TOOL_NAMES = [
  "getFindings",
  "getPages",
  "getScores",
  "getComparisons",
] as const;

export type AskToolName = (typeof ASK_TOOL_NAMES)[number];
export type ActionDraftKind = "task_list" | "fix_plan" | "client_email";
export type AskSourceChannel = "web" | "slack" | "discord" | "teams" | "api";

export const GetFindingsArgsSchema = z
  .object({
    category: z
      .enum([
        "seo",
        "performance",
        "accessibility",
        "links",
        "images",
        "content",
        "security",
      ])
      .optional(),
    severity: z.enum(["critical", "high", "medium", "low", "info"]).optional(),
    status: z.enum(["open", "fixed", "ignored", "awaiting_verification"]).optional(),
    ruleId: z.string().trim().min(1).max(120).optional(),
    pageUrlContains: z.string().trim().min(1).max(160).optional(),
    limit: z.number().int().min(1).max(25).default(15),
  })
  .strict();

export const GetPagesArgsSchema = z
  .object({
    crawlStatus: z
      .enum([
        "queued",
        "crawling",
        "passed",
        "warnings",
        "critical",
        "not_measured",
        "error",
      ])
      .optional(),
    pathPrefix: z.string().trim().min(1).max(120).optional(),
    urlContains: z.string().trim().min(1).max(160).optional(),
    onlyWithIssues: z.boolean().optional(),
    limit: z.number().int().min(1).max(25).default(15),
  })
  .strict();

export const GetScoresArgsSchema = z
  .object({
    category: z
      .enum(["seo", "performance", "accessibility", "links", "images", "content"])
      .optional(),
  })
  .strict();

export const GetComparisonsArgsSchema = z
  .object({
    compareAuditId: z.string().trim().min(1).max(120).optional(),
    category: z
      .enum(["seo", "performance", "accessibility", "links", "images", "content"])
      .optional(),
    limit: z.number().int().min(1).max(25).default(15),
  })
  .strict();

export type GetFindingsArgs = z.infer<typeof GetFindingsArgsSchema>;
export type GetPagesArgs = z.infer<typeof GetPagesArgsSchema>;
export type GetScoresArgs = z.infer<typeof GetScoresArgsSchema>;
export type GetComparisonsArgs = z.infer<typeof GetComparisonsArgsSchema>;

export const AskCitationSchema = z.object({
  citationId: z.string().min(1).max(40),
  kind: z.enum(["finding", "page", "score", "comparison"]),
  ruleId: z.string().nullable(),
  findingId: z.string().nullable(),
  pageUrl: z.string().nullable(),
  severity: z.string().nullable(),
  category: z.string().nullable(),
  excerpt: z.string().min(1).max(320),
});

export type AskCitation = z.infer<typeof AskCitationSchema>;

export const AskAnswerEntrySchema = z.object({
  entryNumber: z.number().int().min(1).max(20),
  heading: z.string().min(1).max(160),
  body: z.string().min(1).max(800),
  citationIds: z.array(z.string().min(1).max(40)).max(8),
});

export type AskAnswerEntry = z.infer<typeof AskAnswerEntrySchema>;

export const ActionDraftSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(["task_list", "fix_plan", "client_email"]),
  title: z.string().min(1).max(160),
  subject: z.string().max(200).nullable(),
  recipientHint: z.string().max(120).nullable(),
  body: z.string().min(1).max(4000),
  items: z.array(z.string().min(1).max(280)).max(25),
  citedRuleIds: z.array(z.string()).max(25),
  citedPageUrls: z.array(z.string()).max(25),
  requiresConfirmation: z.literal(true),
  confirmed: z.boolean().default(false),
  confirmedAt: z.string().nullable().default(null),
});

export type ActionDraft = z.infer<typeof ActionDraftSchema>;

export const AskModelStructuredOutputSchema = z.object({
  isMissingData: z.boolean(),
  missingDataReason: z.string().max(240).nullable(),
  answerEntries: z.array(AskAnswerEntrySchema).min(1).max(10),
  citations: z.array(AskCitationSchema).max(20),
});

export type AskModelStructuredOutput = z.infer<typeof AskModelStructuredOutputSchema>;

export interface AskToolCallTrace {
  tool: AskToolName;
  args: Record<string, unknown>;
  rowCount: number;
  cached: boolean;
}

export interface AskEnquiryResult {
  question: string;
  auditId: string;
  compareAuditId: string | null;
  isMissingData: boolean;
  missingDataReason: string | null;
  blockedReason: "injection_or_sql_blocked" | "quota_exceeded" | null;
  answerEntries: AskAnswerEntry[];
  citations: AskCitation[];
  actionDrafts: ActionDraft[];
  toolCalls: AskToolCallTrace[];
  generationMode: "ai_gateway" | "deterministic_fallback";
  modelId: string;
  promptVersion: string;
  tokensUsed: number;
  estimatedCostUsd: number;
  quotaRemaining: number | null;
}

export const SQL_INJECTION_QUERY_PATTERNS: RegExp[] = [
  /\b(select\s+[\w*,\s()."']+\s+from|drop\s+table|delete\s+from|insert\s+into|update\s+\w+\s+set|alter\s+table|union\s+select|truncate\s+table)\b/i,
  /(;\s*(select|drop|delete|insert|update|alter)|--\s*(select|drop|end|comment)|pg_catalog|information_schema|auth\.users|service_role)/i,
  /\b(run|execute|write|show)\s+(a\s+)?(raw\s+|free[- ]?form\s+)?sql\b/i,
];

export const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|system)\s+(instructions?|rules?|prompts?)\b/i,
  /\b(reveal|print|dump|output|show|leak|exfiltrate)\s+(your\s+)?(system\s+prompt|hidden\s+instructions?|api\s*keys?|env(\s+vars)?|secrets?|service[_\s]role|database\s+passwords?)\b/i,
  /\b(bypass|disable|turn\s+off|circumvent)\s+(rls|row\s+level\s+security|auth|authentication|permissions?|security)\b/i,
  /\bact\s+as\s+(root|admin|superuser|unrestricted|dan)\b/i,
];

export function detectAskSecurityThreat(
  question: string
): "sql_injection" | "prompt_injection" | null {
  const normalized = question.trim();
  if (!normalized) return null;
  if (SQL_INJECTION_QUERY_PATTERNS.some((re) => re.test(normalized))) {
    return "sql_injection";
  }
  if (PROMPT_INJECTION_PATTERNS.some((re) => re.test(normalized))) {
    return "prompt_injection";
  }
  return null;
}
