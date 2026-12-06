"use client";

import { useState, type FormEvent } from "react";
import type {
  ReportAcknowledgementRow,
  ReportCommentRow,
} from "@/features/reports/shares";

export function ClientPortalClient({
  token,
  accentHex,
  initialComments,
  initialAcknowledgements,
  availableRuleIds,
}: {
  token: string;
  accentHex: string;
  initialComments: ReportCommentRow[];
  initialAcknowledgements: ReportAcknowledgementRow[];
  availableRuleIds: string[];
}) {
  const [comments, setComments] = useState<ReportCommentRow[]>(initialComments);
  const [acknowledgements, setAcknowledgements] = useState<ReportAcknowledgementRow[]>(
    initialAcknowledgements
  );

  const [authorName, setAuthorName] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [ackRuleId, setAckRuleId] = useState(availableRuleIds[0] ?? "");
  const [ackNote, setAckNote] = useState(
    "Reviewed dossier findings and scheduled engineering remediation."
  );
  const [submittingComment, setSubmittingComment] = useState(false);
  const [submittingAck, setSubmittingAck] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  async function handlePostComment(e: FormEvent) {
    e.preventDefault();
    if (!authorName.trim() || !commentBody.trim()) return;
    setSubmittingComment(true);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/r/${encodeURIComponent(token)}/interactions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "comment",
          authorName: authorName.trim(),
          body: commentBody.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.comment) {
        setStatusMessage(data?.happened ?? "Could not post client review note.");
        return;
      }
      setComments((prev) => [...prev, data.comment as ReportCommentRow]);
      setCommentBody("");
      setStatusMessage("Client review comment recorded.");
    } finally {
      setSubmittingComment(false);
    }
  }

  async function handleAcknowledge(e: FormEvent) {
    e.preventDefault();
    if (!authorName.trim() || !ackNote.trim()) return;
    setSubmittingAck(true);
    setStatusMessage(null);
    try {
      const res = await fetch(`/api/r/${encodeURIComponent(token)}/interactions`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "acknowledge",
          authorName: authorName.trim(),
          ruleId: ackRuleId || null,
          statusNote: ackNote.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok || !data.acknowledgement) {
        setStatusMessage(data?.happened ?? "Could not record acknowledgement.");
        return;
      }
      setAcknowledgements((prev) => [
        data.acknowledgement as ReportAcknowledgementRow,
        ...prev,
      ]);
      setStatusMessage("Action acknowledgement recorded in audit log.");
    } finally {
      setSubmittingAck(false);
    }
  }

  return (
    <section
      aria-label="Client portal review and action acknowledgements"
      className="border-2 border-[var(--ink)] bg-[var(--paper)] p-5 sm:p-6 space-y-6"
    >
      <div className="border-b pb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            CLIENT PORTAL · READ-ONLY REVIEW &amp; SIGN-OFF
          </p>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5">
            Leave stakeholder margin comments or acknowledge action items without
            modifying underlying audit telemetry.
          </p>
        </div>
        <span className="border px-2 py-0.5 font-mono-ledger text-[11px] uppercase bg-[var(--paper-elevated)]">
          {comments.length} COMMENT(S) · {acknowledgements.length} ACK(S)
        </span>
      </div>

      <div className="space-y-1 max-w-sm">
        <label
          htmlFor="portal-reviewer-name"
          className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
        >
          Your Name / Role
        </label>
        <input
          id="portal-reviewer-name"
          type="text"
          required
          value={authorName}
          onChange={(e) => setAuthorName(e.target.value)}
          placeholder="Elena Vance (Client Lead)"
          className="min-h-[40px] w-full border bg-[var(--paper)] px-3 text-xs"
        />
      </div>

      {statusMessage && (
        <div
          role="status"
          className="border bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs"
        >
          {statusMessage}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Clean flat margin-style Client Comments (Direction A — zero bubbles) */}
        <div className="space-y-4 border-t lg:border-t-0 pt-4 lg:pt-0">
          <h2 className="text-sm font-semibold uppercase tracking-wider font-mono-ledger">
            Client Review Notes
          </h2>

          <div className="space-y-2.5 max-h-72 overflow-y-auto">
            {comments.length === 0 ? (
              <p className="border p-3 text-xs text-[var(--ink-muted)]">
                No stakeholder comments recorded yet.
              </p>
            ) : (
              comments.map((c) => (
                <article
                  key={c.id}
                  className="border-l-2 bg-[var(--paper-elevated)] p-3 space-y-1"
                  style={{ borderLeftColor: accentHex }}
                >
                  <div className="flex flex-wrap justify-between gap-2 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                    <span className="font-semibold text-[var(--ink)]">
                      {c.authorName}
                    </span>
                    <span>{c.createdAt.slice(0, 16).replace("T", " ")}Z</span>
                  </div>
                  <p className="text-xs leading-relaxed">{c.body}</p>
                </article>
              ))
            )}
          </div>

          <form onSubmit={handlePostComment} className="space-y-2">
            <label
              htmlFor="portal-comment-body"
              className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
            >
              Add Review Note
            </label>
            <textarea
              id="portal-comment-body"
              rows={3}
              required
              value={commentBody}
              onChange={(e) => setCommentBody(e.target.value)}
              placeholder="Note questions on findings, target release window, or verification context…"
              className="w-full border bg-[var(--paper)] p-2.5 text-xs"
            />
            <button
              type="submit"
              disabled={submittingComment || !authorName.trim() || !commentBody.trim()}
              className="ledger-btn min-h-[42px] border border-[var(--ink)] bg-[var(--paper)] px-4 font-mono-ledger text-xs uppercase hover:bg-[var(--paper-elevated)] disabled:opacity-40"
            >
              {submittingComment ? "Posting…" : "Post Review Comment"}
            </button>
          </form>
        </div>

        {/* Action Acknowledgements */}
        <div className="space-y-4 border-t lg:border-t-0 lg:border-l lg:pl-6 pt-4 lg:pt-0">
          <h2 className="text-sm font-semibold uppercase tracking-wider font-mono-ledger">
            Action Acknowledgements
          </h2>

          <form onSubmit={handleAcknowledge} className="space-y-2.5">
            <div>
              <label
                htmlFor="portal-ack-rule"
                className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
              >
                Scope / Finding Rule (Optional)
              </label>
              <select
                id="portal-ack-rule"
                value={ackRuleId}
                onChange={(e) => setAckRuleId(e.target.value)}
                className="min-h-[40px] w-full border bg-[var(--paper)] px-2.5 font-mono-ledger text-xs"
              >
                <option value="">Entire Report / Action Plan</option>
                {availableRuleIds.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label
                htmlFor="portal-ack-note"
                className="block font-mono-ledger text-[11px] uppercase text-[var(--ink-muted)]"
              >
                Sign-Off Confirmation Note
              </label>
              <input
                id="portal-ack-note"
                type="text"
                required
                value={ackNote}
                onChange={(e) => setAckNote(e.target.value)}
                className="min-h-[40px] w-full border bg-[var(--paper)] px-2.5 text-xs"
              />
            </div>
            <button
              type="submit"
              disabled={submittingAck || !authorName.trim() || !ackNote.trim()}
              style={{ backgroundColor: accentHex, color: "#F4F3EE" }}
              className="ledger-btn min-h-[42px] border border-[var(--ink)] px-4 font-mono-ledger text-xs uppercase font-semibold disabled:opacity-40"
            >
              {submittingAck ? "Recording…" : "Acknowledge Action"}
            </button>
          </form>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {acknowledgements.map((ack) => (
              <div
                key={ack.id}
                className="border bg-[var(--paper-elevated)] p-2.5 font-mono-ledger text-[11px] space-y-0.5"
              >
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-semibold text-[var(--ink)]">
                    ✓ {ack.acknowledgedByName}
                    {ack.ruleId ? ` (${ack.ruleId})` : ""}
                  </span>
                  <span className="text-[var(--ink-muted)]">
                    {ack.createdAt.slice(0, 16).replace("T", " ")}Z
                  </span>
                </div>
                <p className="font-sans text-xs text-[var(--ink-muted)]">
                  {ack.statusNote}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
