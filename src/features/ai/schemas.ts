import { z } from "zod";

export const AI_PROMPT_VERSION = "ai-grounded-v1.0.0" as const;

// Model IDs verified directly against https://ai-gateway.vercel.sh/v1/models
export const AI_MODEL_CHAIN = [
  "openai/gpt-4o-mini",
  "google/gemini-2.5-flash",
  "anthropic/claude-haiku-4.5",
] as const;

export const AI_COST_PER_1K_TOKENS_USD: Record<string, number> = {
  "openai/gpt-4o-mini": 0.0004,
  "google/gemini-2.5-flash": 0.0003,
  "anthropic/claude-haiku-4.5": 0.001,
};

export const AI_DAILY_QUOTAS = {
  memberExplanations: 40,
  guestExplanations: 8,
  memberSummaries: 12,
  guestSummaries: 2,
} as const;

export const EvidenceReferenceSchema = z.object({
  claim: z.string().trim().min(4).max(240),
  ruleId: z.string().trim().min(3).max(24),
  sourceField: z.enum([
    "evidence",
    "snippet",
    "selector",
    "page_url",
    "metrics",
    "rule_metadata",
  ]),
  quotedFragment: z.string().trim().min(2).max(240),
});

export type EvidenceReference = z.infer<typeof EvidenceReferenceSchema>;

export const GroundedExplanationSchema = z.object({
  summary: z.string().trim().min(10).max(520),
  impact: z.string().trim().min(10).max(420),
  steps: z.array(z.string().trim().min(4).max(260)).min(1).max(6),
  codeExample: z
    .object({
      language: z.enum(["html", "tsx", "css", "http", "json"]),
      before: z.string().max(480),
      after: z.string().max(480),
    })
    .nullable(),
  uncertainty: z.string().trim().min(8).max(420),
  evidenceReferences: z.array(EvidenceReferenceSchema).min(1).max(8),
});

export type GroundedExplanationPayload = z.infer<typeof GroundedExplanationSchema>;

export const FixDraftKindSchema = z.enum([
  "title",
  "meta_description",
  "alt_text",
  "structured_data",
]);

export type FixDraftKind = z.infer<typeof FixDraftKindSchema>;

export const GroundedFixDraftSchema = z.object({
  draftLabel: z.literal("draft - review"),
  kind: FixDraftKindSchema,
  proposedValue: z.string().trim().min(5).max(1600),
  imageInspectedDirectly: z.boolean(),
  uncertainty: z.string().trim().min(8).max(440),
  evidenceReferences: z.array(EvidenceReferenceSchema).min(1).max(6),
});

export type GroundedFixDraftPayload = z.infer<typeof GroundedFixDraftSchema>;

export const ExecutiveStrengthItemSchema = z.object({
  point: z.string().trim().min(6).max(280),
  evidenceRef: z.string().trim().min(3).max(180),
});

export const ExecutiveRiskItemSchema = z.object({
  risk: z.string().trim().min(6).max(280),
  evidenceRef: z.string().trim().min(3).max(180),
});

export const ExecutiveOrderItemSchema = z.object({
  priorityRank: z.number().int().min(1),
  action: z.string().trim().min(6).max(280),
  ruleId: z.string().trim().min(3).max(24),
  effort: z.enum(["quick", "moderate", "substantial"]),
});

export const GroundedExecutiveSummarySchema = z.object({
  strengths: z.array(ExecutiveStrengthItemSchema).min(1).max(5),
  topRisks: z.array(ExecutiveRiskItemSchema).min(0).max(5),
  suggestedOrderOfWork: z.array(ExecutiveOrderItemSchema).min(0).max(6),
  uncertainty: z.string().trim().min(8).max(440),
});

export type GroundedExecutiveSummaryPayload = z.infer<
  typeof GroundedExecutiveSummarySchema
>;
