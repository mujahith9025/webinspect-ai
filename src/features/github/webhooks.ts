import crypto from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { isGitHubIssuesEnabled } from "@/flags";
import { decryptChannelSecret } from "@/features/notifications/crypto";

export interface GitHubWebhookPayload {
  action?: string;
  issue?: {
    number?: number;
    state?: string;
    html_url?: string;
    title?: string;
  };
  repository?: {
    full_name?: string;
    private?: boolean;
  };
  installation?: {
    id?: number | string;
  };
}

export interface ProcessWebhookResult {
  ok: boolean;
  statusCode: number;
  processingStatus: "processed" | "ignored" | "rejected_forged" | "error";
  duplicate?: boolean;
  updatedFindingCount: number;
  updatedIssueLinkCount: number;
  message: string;
}

export function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string | null | undefined
): boolean {
  if (!secret || !signatureHeader) {
    return false;
  }

  const trimmedSig = signatureHeader.trim();
  if (!trimmedSig.startsWith("sha256=")) {
    return false;
  }

  const providedHex = trimmedSig.slice("sha256=".length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(providedHex)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(providedHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (providedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

export function computeGitHubWebhookSignature(rawBody: string, secret: string): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

export async function processGitHubWebhook(
  admin: SupabaseClient,
  params: {
    rawBody: string;
    eventType: string | null;
    deliveryId: string | null;
    signature256: string | null;
    envWebhookSecret?: string | null;
  }
): Promise<ProcessWebhookResult> {
  const enabled = await isGitHubIssuesEnabled();
  if (!enabled) {
    return {
      ok: false,
      statusCode: 503,
      processingStatus: "ignored",
      updatedFindingCount: 0,
      updatedIssueLinkCount: 0,
      message: "GitHub Issues integration is disabled by feature flag.",
    };
  }

  let parsed: GitHubWebhookPayload;
  try {
    parsed = JSON.parse(params.rawBody) as GitHubWebhookPayload;
  } catch {
    return {
      ok: false,
      statusCode: 400,
      processingStatus: "error",
      updatedFindingCount: 0,
      updatedIssueLinkCount: 0,
      message: "Malformed JSON webhook body.",
    };
  }

  const eventType = (params.eventType || "unknown").trim();
  const action = parsed.action?.trim() || null;
  const repoFullName = parsed.repository?.full_name?.trim() || null;
  const issueNumber =
    typeof parsed.issue?.number === "number" ? parsed.issue.number : null;
  const deliveryId = params.deliveryId?.trim() || null;

  if (deliveryId) {
    const { data: existingEvent } = await admin
      .from("webhook_events")
      .select("id, processing_status")
      .eq("delivery_id", deliveryId)
      .maybeSingle();

    if (existingEvent) {
      return {
        ok: true,
        statusCode: 200,
        processingStatus:
          existingEvent.processing_status as ProcessWebhookResult["processingStatus"],
        duplicate: true,
        updatedFindingCount: 0,
        updatedIssueLinkCount: 0,
        message: "Duplicate GitHub webhook delivery already recorded.",
      };
    }
  }

  // Gather candidate repo_links + integration webhook secrets for this repository.
  const { data: matchingRepoLinks } = repoFullName
    ? await admin
        .from("repo_links")
        .select("id, user_id, project_id, integration_id")
        .eq("full_name", repoFullName)
    : {
        data: [] as Array<{
          id: string;
          user_id: string;
          project_id: string;
          integration_id: string;
        }>,
      };

  const repoLinks = matchingRepoLinks ?? [];
  const integrationIds = Array.from(new Set(repoLinks.map((r) => r.integration_id)));

  const { data: integrationRows } =
    integrationIds.length > 0
      ? await admin
          .from("integrations")
          .select("id, user_id, webhook_secret_encrypted")
          .in("id", integrationIds)
      : {
          data: [] as Array<{
            id: string;
            user_id: string;
            webhook_secret_encrypted: string | null;
          }>,
        };

  const globalSecret =
    params.envWebhookSecret?.trim() ||
    process.env.GITHUB_WEBHOOK_SECRET?.trim() ||
    null;

  const verifiedIntegrationIds = new Set<string>();
  let anySecretConfigured = Boolean(globalSecret);
  let globalSignatureValid = false;

  if (
    globalSecret &&
    verifyGitHubWebhookSignature(params.rawBody, params.signature256, globalSecret)
  ) {
    globalSignatureValid = true;
  }

  for (const integ of integrationRows ?? []) {
    const userSecret = decryptChannelSecret(integ.webhook_secret_encrypted);
    if (userSecret) {
      anySecretConfigured = true;
      if (
        verifyGitHubWebhookSignature(params.rawBody, params.signature256, userSecret)
      ) {
        verifiedIntegrationIds.add(integ.id);
      }
    }
  }

  const signatureValid =
    anySecretConfigured && (globalSignatureValid || verifiedIntegrationIds.size > 0);

  if (!signatureValid) {
    await admin.from("webhook_events").insert({
      delivery_id: deliveryId,
      user_id: repoLinks[0]?.user_id ?? null,
      integration_id: repoLinks[0]?.integration_id ?? null,
      repo_full_name: repoFullName,
      event_type: eventType,
      action,
      issue_number: issueNumber,
      verified: false,
      signature_valid: false,
      processing_status: "rejected_forged",
      payload_summary: {
        reason: anySecretConfigured
          ? "Invalid X-Hub-Signature-256 signature"
          : "No webhook secret configured for verification",
      },
      error_message: "Rejected forged or unsigned GitHub webhook.",
    });

    return {
      ok: false,
      statusCode: 401,
      processingStatus: "rejected_forged",
      updatedFindingCount: 0,
      updatedIssueLinkCount: 0,
      message: "Invalid or missing GitHub X-Hub-Signature-256 signature.",
    };
  }

  // Scope repo links strictly to integrations whose secret validated (or all matching if signed with global app webhook secret).
  const verifiedRepoLinks = globalSignatureValid
    ? repoLinks
    : repoLinks.filter((r) => verifiedIntegrationIds.has(r.integration_id));

  let updatedIssueLinkCount = 0;
  let updatedFindingCount = 0;
  let processingStatus: ProcessWebhookResult["processingStatus"] = "ignored";
  let message = "Webhook verified; no matching linked findings required update.";

  if (
    eventType === "repository" &&
    action === "deleted" &&
    verifiedRepoLinks.length > 0
  ) {
    const repoLinkIds = verifiedRepoLinks.map((r) => r.id);
    const { data: updatedLinks } = await admin
      .from("issue_links")
      .update({ sync_status: "repo_deleted" })
      .in("repo_link_id", repoLinkIds)
      .select("id");

    updatedIssueLinkCount = updatedLinks?.length ?? 0;
    processingStatus = "processed";
    message = `Marked ${updatedIssueLinkCount} issue link(s) as repo_deleted.`;
  } else if (
    eventType === "issues" &&
    issueNumber !== null &&
    verifiedRepoLinks.length > 0 &&
    (action === "closed" || action === "reopened" || action === "deleted")
  ) {
    const repoLinkIds = verifiedRepoLinks.map((r) => r.id);
    const { data: linkedIssues } = await admin
      .from("issue_links")
      .select("id, project_id, finding_id, rule_id")
      .in("repo_link_id", repoLinkIds)
      .eq("github_issue_number", issueNumber);

    const targets = linkedIssues ?? [];
    if (targets.length > 0) {
      if (action === "closed") {
        // Closing an issue sets awaiting_verification ONLY — live verification is required for 'fixed'.
        const { data: updatedLinks } = await admin
          .from("issue_links")
          .update({
            issue_state: "closed",
            sync_status: "awaiting_verification",
          })
          .in(
            "id",
            targets.map((t) => t.id)
          )
          .select("id");
        updatedIssueLinkCount = updatedLinks?.length ?? 0;

        for (const link of targets) {
          const { data: projectAudits } = await admin
            .from("audits")
            .select("id")
            .eq("project_id", link.project_id);

          const auditIds = (projectAudits ?? []).map((a) => a.id);
          if (auditIds.length === 0) continue;

          const nowIso = new Date().toISOString();
          const { data: updatedFindings } = await admin
            .from("findings")
            .update({
              status: "awaiting_verification",
              status_reason: `GitHub issue #${issueNumber} closed — run live Verify check to confirm fix.`,
              status_updated_at: nowIso,
            })
            .in("audit_id", auditIds)
            .eq("rule_id", link.rule_id)
            .in("status", ["open"])
            .select("id");

          updatedFindingCount += updatedFindings?.length ?? 0;
        }

        processingStatus = "processed";
        message = `Issue #${issueNumber} closed -> moved ${updatedFindingCount} finding(s) to awaiting_verification.`;
      } else if (action === "reopened") {
        const { data: updatedLinks } = await admin
          .from("issue_links")
          .update({
            issue_state: "open",
            sync_status: "linked",
          })
          .in(
            "id",
            targets.map((t) => t.id)
          )
          .select("id");
        updatedIssueLinkCount = updatedLinks?.length ?? 0;

        for (const link of targets) {
          const { data: projectAudits } = await admin
            .from("audits")
            .select("id")
            .eq("project_id", link.project_id);

          const auditIds = (projectAudits ?? []).map((a) => a.id);
          if (auditIds.length === 0) continue;

          const nowIso = new Date().toISOString();
          const { data: updatedFindings } = await admin
            .from("findings")
            .update({
              status: "open",
              status_reason: `GitHub issue #${issueNumber} reopened.`,
              status_updated_at: nowIso,
            })
            .in("audit_id", auditIds)
            .eq("rule_id", link.rule_id)
            .eq("status", "awaiting_verification")
            .select("id");

          updatedFindingCount += updatedFindings?.length ?? 0;
        }

        processingStatus = "processed";
        message = `Issue #${issueNumber} reopened -> moved ${updatedFindingCount} finding(s) back to open.`;
      } else if (action === "deleted") {
        const { data: updatedLinks } = await admin
          .from("issue_links")
          .update({
            issue_state: "closed",
            sync_status: "repo_deleted",
          })
          .in(
            "id",
            targets.map((t) => t.id)
          )
          .select("id");
        updatedIssueLinkCount = updatedLinks?.length ?? 0;
        processingStatus = "processed";
        message = `Issue #${issueNumber} deleted on GitHub.`;
      }
    }
  }

  await admin.from("webhook_events").insert({
    delivery_id: deliveryId,
    user_id: verifiedRepoLinks[0]?.user_id ?? repoLinks[0]?.user_id ?? null,
    integration_id:
      verifiedRepoLinks[0]?.integration_id ?? repoLinks[0]?.integration_id ?? null,
    repo_full_name: repoFullName,
    event_type: eventType,
    action,
    issue_number: issueNumber,
    verified: true,
    signature_valid: true,
    processing_status: processingStatus,
    payload_summary: {
      updatedIssueLinkCount,
      updatedFindingCount,
      issueUrl: parsed.issue?.html_url ?? null,
    },
  });

  return {
    ok: true,
    statusCode: 200,
    processingStatus,
    updatedFindingCount,
    updatedIssueLinkCount,
    message,
  };
}
