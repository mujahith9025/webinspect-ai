import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  executeTeamChatEnquiry,
  verifySlackRequestSignature,
} from "@/features/ai/ask-store";
import { isAskYourAuditEnabled } from "@/flags";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

const JsonChatAskSchema = z.object({
  channelType: z.enum(["slack", "discord", "teams"]).default("slack"),
  channelId: z.string().trim().min(2).max(100),
  question: z.string().trim().min(2).max(800),
  auditId: z.string().uuid().optional(),
});

function parseSlashCommandArgs(rawText: string): {
  auditId?: string;
  question: string;
} {
  const trimmed = rawText.trim();
  const uuidMatch = trimmed.match(
    /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\s+(.+)$/i
  );
  if (uuidMatch) {
    return {
      auditId: uuidMatch[1],
      question: uuidMatch[2].trim(),
    };
  }
  return { question: trimmed };
}

/**
 * Team Chat `/ask` endpoint (Slack slash commands / signed team chat requests).
 * Enforces Slack HMAC-SHA256 signing secret verification and resolves permissions
 * strictly to the linked channel owner's Supabase account.
 */
export async function POST(request: NextRequest) {
  if (!(await isAskYourAuditEnabled())) {
    return NextResponse.json(
      { response_type: "ephemeral", text: "Ask Your Audit is currently disabled." },
      { status: 503 }
    );
  }

  const rawBody = await request.text();
  const signingSecret = process.env.SLACK_SIGNING_SECRET?.trim();
  if (!signingSecret) {
    return NextResponse.json(
      {
        error: "CHAT_SIGNING_UNCONFIGURED",
        happened:
          "SLACK_SIGNING_SECRET is required to authenticate team chat /ask requests.",
      },
      { status: 503 }
    );
  }

  const verified = await verifySlackRequestSignature({
    signingSecret,
    timestampHeader: request.headers.get("x-slack-request-timestamp"),
    signatureHeader: request.headers.get("x-slack-signature"),
    rawBody,
  });

  if (!verified) {
    return NextResponse.json(
      {
        error: "INVALID_CHAT_SIGNATURE",
        happened: "Slack request signature failed verification.",
      },
      { status: 401 }
    );
  }

  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json({ error: "SERVICE_UNAVAILABLE" }, { status: 503 });
  }

  const contentType = request.headers.get("content-type") ?? "";
  let channelType: "slack" | "discord" | "teams" = "slack";
  let externalChannelId = "";
  let question = "";
  let requestedAuditId: string | undefined;

  if (contentType.includes("application/x-www-form-urlencoded")) {
    const form = new URLSearchParams(rawBody);
    externalChannelId = form.get("channel_id")?.trim() ?? "";
    const parsedCmd = parseSlashCommandArgs(form.get("text") ?? "");
    question = parsedCmd.question;
    requestedAuditId = parsedCmd.auditId;
  } else {
    const jsonRaw = (() => {
      try {
        return JSON.parse(rawBody);
      } catch {
        return null;
      }
    })();
    const parsed = JsonChatAskSchema.safeParse(jsonRaw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "INVALID_CHAT_PAYLOAD", happened: parsed.error.issues[0]?.message },
        { status: 400 }
      );
    }
    channelType = parsed.data.channelType;
    externalChannelId = parsed.data.channelId;
    question = parsed.data.question;
    requestedAuditId = parsed.data.auditId;
  }

  if (!externalChannelId || question.length < 2) {
    return NextResponse.json(
      {
        response_type: "ephemeral",
        text: "Provide a channel ID and question (e.g. `/ask what should we fix first?`).",
      },
      { status: 400 }
    );
  }

  const out = await executeTeamChatEnquiry({
    admin,
    channelType,
    externalChannelId,
    question,
    requestedAuditId,
  });

  if (!out.ok) {
    return NextResponse.json(
      {
        response_type: "ephemeral",
        error: out.error,
        text: out.error,
      },
      { status: out.status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      response_type: "ephemeral",
      text: out.text,
      result: out.result,
    },
    { status: 200 }
  );
}
