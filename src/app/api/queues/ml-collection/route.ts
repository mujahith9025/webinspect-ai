import { handleCallback } from "@vercel/queue";
import {
  collectConsentedAuditSample,
  collectConsentedFindingFeedback,
  type QueuedMlCollectionMessage,
} from "@/features/ml/collection";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 60;

export const POST = handleCallback(async (message: unknown) => {
  const admin = createSupabaseAdminClient();
  if (!admin) return;

  const job = message as Partial<QueuedMlCollectionMessage> | null;
  if (!job || typeof job.kind !== "string") return;

  if (job.kind === "audit_completed" && typeof job.auditId === "string") {
    await collectConsentedAuditSample(admin, job.auditId);
    return;
  }

  if (job.kind === "finding_feedback" && typeof job.findingId === "string") {
    await collectConsentedFindingFeedback(admin, job.findingId);
  }
});
