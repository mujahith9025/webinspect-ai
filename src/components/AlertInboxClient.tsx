"use client";

import { useMemo, useState } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";
import { useWorkspaceView } from "@/components/workspace/WorkspaceProvider";

export interface AlertEventItem {
  id: string;
  project_id: string;
  event_kind: string;
  rule_type: string | null;
  severity: string;
  title: string;
  summary: string;
  evidence: Record<string, unknown>;
  status: "unread" | "acknowledged" | "resolved";
  created_at: string;
}

export interface AlertRuleItem {
  ruleType:
    | "score_drop"
    | "new_critical"
    | "new_broken_links"
    | "site_unreachable"
    | "cwv_worsened";
  isEnabled: boolean;
  thresholdValue: number;
}

export interface NotificationChannelItem {
  id: string;
  channel_type: "in_app" | "email" | "slack" | "discord" | "teams" | "webhook";
  label: string;
  target_display: string;
  is_enabled: boolean;
  is_verified: boolean;
  digest_subscribed: boolean;
  unsubscribed_at: string | null;
  last_tested_at: string | null;
}

export interface DeliveryItem {
  id: string;
  channel_type: string;
  status: string;
  attempt_count: number;
  http_status: number | null;
  error_message: string | null;
  created_at: string;
}

const RULE_LABELS: Record<AlertRuleItem["ruleType"], string> = {
  score_drop: "Health Score Drop (points)",
  new_critical: "New Critical Issue Count",
  new_broken_links: "New Broken Links Count",
  site_unreachable: "Site Unreachable (retry confirmed)",
  cwv_worsened: "Core Web Vitals Worsened",
};

export function AlertInboxClient({
  initialFeatureEnabled,
  initialEvents,
  initialRules,
  initialChannels,
  initialDeliveries,
  userEmail,
}: {
  initialFeatureEnabled: boolean;
  initialEvents: AlertEventItem[];
  initialRules: AlertRuleItem[];
  initialChannels: NotificationChannelItem[];
  initialDeliveries: DeliveryItem[];
  userEmail: string | null;
}) {
  const { viewMode } = useWorkspaceView();
  const [featureEnabled] = useState(initialFeatureEnabled);
  const [showRawEvidenceJson, setShowRawEvidenceJson] = useState(false);
  const [showDeliveryLog, setShowDeliveryLog] = useState(false);
  const [events, setEvents] = useState(initialEvents);
  const [rules, setRules] = useState(initialRules);
  const [channels, setChannels] = useState(initialChannels);
  const [deliveries, setDeliveries] = useState(initialDeliveries);

  const [filter, setFilter] = useState<"all" | "unread" | "digest">("all");
  const [selectedId, setSelectedId] = useState<string | null>(
    initialEvents[0]?.id ?? null
  );
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  // Add channel form state
  const [channelType, setChannelType] =
    useState<NotificationChannelItem["channel_type"]>("email");
  const [channelLabel, setChannelLabel] = useState("Operations Email");
  const [channelTarget, setChannelTarget] = useState(userEmail ?? "");
  const [connectorUid, setConnectorUid] = useState("");
  const [connectorChannelId, setConnectorChannelId] = useState("");

  const filteredEvents = useMemo(() => {
    if (filter === "unread") return events.filter((e) => e.status === "unread");
    if (filter === "digest")
      return events.filter((e) => e.event_kind === "weekly_digest");
    return events;
  }, [events, filter]);

  const selectedEvent = useMemo(
    () => filteredEvents.find((e) => e.id === selectedId) ?? filteredEvents[0] ?? null,
    [filteredEvents, selectedId]
  );

  async function refreshAll() {
    const res = await fetch("/api/alerts");
    if (!res.ok) return;
    const json = await res.json();
    setEvents(json.events ?? []);
    setRules(json.rules ?? []);
    setChannels(json.channels ?? []);
    setDeliveries(json.deliveries ?? []);
  }

  async function handleAcknowledge(
    eventId: string,
    status: "acknowledged" | "resolved"
  ) {
    setBusy(true);
    try {
      const res = await fetch("/api/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "acknowledge_event", eventId, status }),
      });
      if (res.ok) {
        await refreshAll();
        setNotice(`Marked entry as ${status}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRule(rule: AlertRuleItem) {
    setBusy(true);
    try {
      const res = await fetch("/api/alerts", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "upsert_rule",
          ruleType: rule.ruleType,
          isEnabled: rule.isEnabled,
          thresholdValue: rule.thresholdValue,
        }),
      });
      if (res.ok) {
        await refreshAll();
        setNotice(`Updated rule: ${RULE_LABELS[rule.ruleType]}.`);
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAddChannel() {
    setBusy(true);
    setNotice(null);
    try {
      const payload: Record<string, unknown> = {
        channelType,
        label: channelLabel || channelType.toUpperCase(),
      };
      if (channelType === "email") {
        payload.email = channelTarget;
      } else if (connectorUid.trim() && connectorChannelId.trim()) {
        payload.connectorUid = connectorUid.trim();
        payload.channelId = connectorChannelId.trim();
      } else if (channelType !== "in_app") {
        payload.webhookUrl = channelTarget;
      }

      const res = await fetch("/api/notifications/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setNotice(json.happened ?? "Could not add notification channel.");
        return;
      }
      await refreshAll();
      setNotice(`Connected ${channelType} channel (${json.channel.target_display}).`);
    } finally {
      setBusy(false);
    }
  }

  async function handleTestChannel(channelId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(`/api/notifications/channels/${channelId}/test`, {
        method: "POST",
      });
      const json = await res.json();
      await refreshAll();
      setNotice(
        json.ok
          ? "Test notification delivered cleanly."
          : (json.happened ?? `Delivery status: ${json.status}`)
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnectChannel(channelId: string) {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/notifications/channels?channelId=${encodeURIComponent(channelId)}`,
        { method: "DELETE" }
      );
      if (res.ok) {
        await refreshAll();
        setNotice("Channel disconnected and encrypted credentials wiped.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleUnsubscribeChannel(channelId: string, scope: "all" | "digest") {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/notifications/unsubscribe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channelId, scope }),
      });
      if (res.ok) {
        await refreshAll();
        setNotice(
          scope === "digest"
            ? "Unsubscribed channel from weekly digests."
            : "Unsubscribed channel from all notifications."
        );
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateDigest() {
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "generate_digest" }),
      });
      const json = await res.json();
      await refreshAll();
      setNotice(
        json.alertEventId
          ? "Weekly digest compiled and logged to inbox."
          : "No completed scheduled audits available for digest yet."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-8">
      <header className="border-b pb-5 flex flex-wrap items-baseline justify-between gap-4">
        <div>
          <p className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]">
            {viewMode === "simple"
              ? "14 // ALERTS & NOTIFICATIONS"
              : "SHEET 14 // DATED LOGBOOK & CHANNELS"}
          </p>
          <h1 className="mt-1.5 text-2xl sm:text-3xl font-semibold tracking-tight">
            Alert Logbook &amp; Notification Channels
          </h1>
          {viewMode === "simple" && (
            <p className="mt-1 text-sm text-[var(--ink-muted)]">
              Review score drops or new urgent issues and choose where alerts are sent.
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["all", "unread", "digest"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setFilter(tab)}
              aria-pressed={filter === tab}
              className={`min-h-[38px] px-3 border font-mono-ledger text-xs uppercase cursor-pointer ${
                filter === tab
                  ? "bg-[var(--ink)] text-[var(--paper)] border-[var(--ink)]"
                  : "bg-[var(--paper)] hover:bg-[var(--paper-elevated)]"
              }`}
            >
              {tab}
            </button>
          ))}
          <LedgerButton
            variant="secondary"
            disabled={busy || !featureEnabled}
            onClick={handleGenerateDigest}
            className="text-xs px-3 py-1.5"
          >
            Compile Weekly Digest
          </LedgerButton>
        </div>
      </header>

      {!featureEnabled && (
        <div
          role="alert"
          className="border-l-2 border-[var(--signal)] bg-[var(--paper-elevated)] p-4 text-sm"
        >
          <p className="font-mono-ledger text-xs font-semibold uppercase text-[var(--signal)]">
            FEATURE_DISABLED // KILL SWITCH ACTIVE
          </p>
          <p className="text-[var(--ink-muted)] mt-1">
            Alert evaluation and outbound deliveries are switched off via{" "}
            <code>scheduled-audits-enabled</code>.
          </p>
        </div>
      )}

      {notice && (
        <p
          role="status"
          className="border-l-2 border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 font-mono-ledger text-xs"
        >
          {notice}
        </p>
      )}

      {/* Main Dated Logbook + Margin Evidence */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section
          aria-labelledby="logbook-heading"
          className="lg:col-span-7 border bg-[var(--paper)]"
        >
          <div className="px-4 py-3 border-b bg-[var(--paper-elevated)] flex items-center justify-between">
            <h2
              id="logbook-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              {viewMode === "simple"
                ? `01 // RECENT ALERTS (${filteredEvents.length})`
                : `01 // CHRONOLOGICAL ALERT LOGBOOK (${filteredEvents.length})`}
            </h2>
          </div>

          {filteredEvents.length === 0 ? (
            <div className="p-6 text-sm text-[var(--ink-muted)]">
              No logbook entries match this filter yet.
            </div>
          ) : (
            <div className="divide-y">
              {filteredEvents.map((ev) => {
                const isSelected = selectedEvent?.id === ev.id;
                const isUnread = ev.status === "unread";
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSelectedId(ev.id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      isUnread ? "border-l-2 border-l-[var(--signal)]" : ""
                    } ${
                      isSelected
                        ? "bg-[var(--paper-elevated)]"
                        : "hover:bg-[var(--paper-elevated)]/60"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 font-mono-ledger text-[11px] text-[var(--ink-muted)]">
                      <span>
                        {new Intl.DateTimeFormat("en-IN", {
                          timeZone: "Asia/Kolkata",
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        }).format(new Date(ev.created_at))}{" "}
                        IST
                      </span>
                      <span
                        className={`px-1.5 py-0.5 uppercase ${
                          ev.severity === "critical" || ev.severity === "high"
                            ? "bg-[var(--signal)] text-[var(--paper)]"
                            : "border text-[var(--ink)]"
                        }`}
                      >
                        {ev.severity} · {ev.status}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-medium text-[var(--ink)]">
                      {ev.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--ink-muted)] line-clamp-2">
                      {ev.summary}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Evidence Margin (Desktop right column / Mobile bottom margin drawer) */}
        <aside
          aria-labelledby="evidence-margin-heading"
          className="lg:col-span-5 border-t-2 lg:border-t border border-[var(--ink)] bg-[var(--paper-elevated)] p-4 space-y-4"
        >
          <div className="border-b pb-2.5">
            <h2
              id="evidence-margin-heading"
              className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
            >
              EVIDENCE MARGIN //{" "}
              {selectedEvent?.rule_type?.toUpperCase() ??
                selectedEvent?.event_kind.toUpperCase() ??
                "EMPTY"}
            </h2>
          </div>

          {!selectedEvent ? (
            <p className="text-xs text-[var(--ink-muted)]">
              Select a logbook entry to inspect baseline vs current evidence.
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <p className="text-sm font-semibold">{selectedEvent.title}</p>
              <p className="text-[var(--ink-muted)] leading-relaxed">
                {selectedEvent.summary}
              </p>
              {viewMode === "simple" && !showRawEvidenceJson ? (
                <div className="border bg-[var(--paper)] p-3 space-y-1.5">
                  {Object.entries(selectedEvent.evidence ?? {}).length === 0 ? (
                    <p className="text-[var(--ink-muted)] font-mono-ledger text-[11px]">
                      No extra numeric details recorded.
                    </p>
                  ) : (
                    <dl className="grid grid-cols-1 gap-1.5 font-mono-ledger text-[11px]">
                      {Object.entries(selectedEvent.evidence ?? {}).map(([k, v]) => (
                        <div
                          key={k}
                          className="flex flex-wrap justify-between gap-2 border-b last:border-b-0 pb-1 last:pb-0"
                        >
                          <dt className="uppercase text-[var(--ink-muted)]">
                            {k.replace(/_/g, " ")}
                          </dt>
                          <dd className="text-[var(--ink)] font-semibold break-all">
                            {typeof v === "object" && v !== null
                              ? JSON.stringify(v)
                              : String(v)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowRawEvidenceJson(true)}
                    className="font-mono-ledger text-[10px] underline text-[var(--ink-muted)] hover:text-[var(--ink)] pt-1 cursor-pointer"
                  >
                    View raw JSON
                  </button>
                </div>
              ) : (
                <div className="space-y-1">
                  <pre className="border bg-[var(--paper)] p-3 font-mono-ledger text-[11px] overflow-x-auto max-h-60">
                    {JSON.stringify(selectedEvent.evidence, null, 2)}
                  </pre>
                  {viewMode === "simple" && (
                    <button
                      type="button"
                      onClick={() => setShowRawEvidenceJson(false)}
                      className="font-mono-ledger text-[10px] underline text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
                    >
                      Show formatted summary
                    </button>
                  )}
                </div>
              )}
              <div className="flex flex-wrap gap-2 pt-2 border-t">
                {selectedEvent.status === "unread" && (
                  <LedgerButton
                    variant="primary"
                    disabled={busy}
                    onClick={() => handleAcknowledge(selectedEvent.id, "acknowledged")}
                    className="text-xs px-3 py-1.5"
                  >
                    Acknowledge
                  </LedgerButton>
                )}
                {selectedEvent.status !== "resolved" && (
                  <LedgerButton
                    variant="secondary"
                    disabled={busy}
                    onClick={() => handleAcknowledge(selectedEvent.id, "resolved")}
                    className="text-xs px-3 py-1.5"
                  >
                    Mark Resolved
                  </LedgerButton>
                )}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* Connected Notification Channels */}
      <section
        aria-labelledby="channels-heading"
        className="border bg-[var(--paper)] p-5 space-y-5"
      >
        <div className="border-b pb-3">
          <h2
            id="channels-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            {viewMode === "simple"
              ? "02 // WHERE ALERTS ARE SENT"
              : "02 // NOTIFICATION CHANNELS (ENCRYPTED SECRETS & SIGNED WEBHOOKS)"}
          </h2>
        </div>

        <div className="divide-y border">
          {channels.length === 0 ? (
            <p className="p-4 text-xs text-[var(--ink-muted)]">
              No channels connected yet. Add Email, Slack, Discord, Teams, or Signed
              Webhook below.
            </p>
          ) : (
            channels.map((ch) => (
              <div
                key={ch.id}
                className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <span className="font-mono-ledger uppercase font-semibold mr-2">
                    [{ch.channel_type}]
                  </span>
                  <span className="font-medium text-sm">{ch.label}</span>
                  <span className="block font-mono-ledger text-[var(--ink-muted)] mt-0.5">
                    Target: {ch.target_display} ·{" "}
                    {ch.unsubscribed_at
                      ? "Unsubscribed"
                      : ch.is_verified
                        ? "Verified"
                        : "Pending test"}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <LedgerButton
                    variant="secondary"
                    disabled={busy || !featureEnabled}
                    onClick={() => handleTestChannel(ch.id)}
                    className="text-xs px-2.5 py-1"
                  >
                    Send Test
                  </LedgerButton>
                  <LedgerButton
                    variant="secondary"
                    disabled={busy}
                    onClick={() => handleUnsubscribeChannel(ch.id, "digest")}
                    className="text-xs px-2.5 py-1"
                  >
                    Unsubscribe Digest
                  </LedgerButton>
                  <LedgerButton
                    variant="secondary"
                    disabled={busy}
                    onClick={() => handleDisconnectChannel(ch.id)}
                    className="text-xs px-2.5 py-1 text-[var(--signal)]"
                  >
                    Disconnect
                  </LedgerButton>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2">
          <label className="block space-y-1 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)]">Type</span>
            <select
              value={channelType}
              onChange={(e) => {
                const next = e.target.value as NotificationChannelItem["channel_type"];
                setChannelType(next);
                setChannelLabel(
                  next === "email"
                    ? "Operations Email"
                    : next === "in_app"
                      ? "In-App Logbook"
                      : `${next.toUpperCase()} Channel`
                );
              }}
              className="w-full min-h-[40px] border bg-[var(--paper)] px-2.5 py-1.5"
            >
              <option value="email">Email (Resend)</option>
              <option value="slack">Slack (Chat SDK / Webhook)</option>
              <option value="discord">Discord (Chat SDK / Webhook)</option>
              <option value="teams">Microsoft Teams (Webhook)</option>
              <option value="webhook">Signed Webhook (HMAC-SHA256)</option>
              <option value="in_app">In-App Logbook Only</option>
            </select>
          </label>

          <label className="block space-y-1 text-xs font-mono-ledger">
            <span className="uppercase text-[var(--ink-muted)]">Label</span>
            <input
              type="text"
              value={channelLabel}
              onChange={(e) => setChannelLabel(e.target.value)}
              className="w-full min-h-[40px] border bg-[var(--paper)] px-2.5 py-1.5"
            />
          </label>

          {channelType !== "in_app" && (
            <label className="block space-y-1 text-xs font-mono-ledger md:col-span-2">
              <span className="uppercase text-[var(--ink-muted)]">
                {channelType === "email"
                  ? "Recipient Email"
                  : "HTTPS Webhook URL (or leave blank if using Vercel Connect)"}
              </span>
              <input
                type={channelType === "email" ? "email" : "url"}
                value={channelTarget}
                onChange={(e) => setChannelTarget(e.target.value)}
                placeholder={
                  channelType === "email"
                    ? "ops@example.com"
                    : "https://hooks.slack.com/services/..."
                }
                className="w-full min-h-[40px] border bg-[var(--paper)] px-2.5 py-1.5"
              />
            </label>
          )}
        </div>

        {(channelType === "slack" || channelType === "discord") && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono-ledger">
            <label className="block space-y-1">
              <span className="uppercase text-[var(--ink-muted)]">
                Optional Vercel Connect UID
              </span>
              <input
                type="text"
                value={connectorUid}
                onChange={(e) => setConnectorUid(e.target.value)}
                placeholder="slack/acme-slack"
                className="w-full min-h-[40px] border bg-[var(--paper)] px-2.5 py-1.5"
              />
            </label>
            <label className="block space-y-1">
              <span className="uppercase text-[var(--ink-muted)]">
                Optional Channel ID
              </span>
              <input
                type="text"
                value={connectorChannelId}
                onChange={(e) => setConnectorChannelId(e.target.value)}
                placeholder="C01234567"
                className="w-full min-h-[40px] border bg-[var(--paper)] px-2.5 py-1.5"
              />
            </label>
          </div>
        )}

        <LedgerButton
          variant="primary"
          disabled={busy || !featureEnabled}
          onClick={handleAddChannel}
        >
          Connect Channel
        </LedgerButton>
      </section>

      {/* Alert Rules & Thresholds */}
      <section
        aria-labelledby="rules-heading"
        className="border bg-[var(--paper)] p-5 space-y-4"
      >
        <div className="border-b pb-3">
          <h2
            id="rules-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            {viewMode === "simple"
              ? "03 // WHEN TO TRIGGER AN ALERT"
              : "03 // ALERT THRESHOLD RULES (VERSION & COVERAGE GUARDED)"}
          </h2>
        </div>

        <div className="divide-y border text-xs">
          {rules.map((r) => (
            <div
              key={r.ruleType}
              className="p-3 flex flex-wrap items-center justify-between gap-3"
            >
              <label className="inline-flex items-center gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={r.isEnabled}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((item) =>
                        item.ruleType === r.ruleType
                          ? { ...item, isEnabled: e.target.checked }
                          : item
                      )
                    )
                  }
                  className="h-4 w-4 accent-[var(--ink)]"
                />
                <span className="font-medium text-sm">{RULE_LABELS[r.ruleType]}</span>
              </label>

              <div className="flex items-center gap-2 font-mono-ledger">
                <label className="sr-only" htmlFor={`thr-${r.ruleType}`}>
                  Threshold for {r.ruleType}
                </label>
                <input
                  id={`thr-${r.ruleType}`}
                  type="number"
                  min={1}
                  max={100}
                  value={r.thresholdValue}
                  onChange={(e) =>
                    setRules((prev) =>
                      prev.map((item) =>
                        item.ruleType === r.ruleType
                          ? { ...item, thresholdValue: Number(e.target.value) }
                          : item
                      )
                    )
                  }
                  className="w-20 border bg-[var(--paper)] px-2 py-1"
                />
                <LedgerButton
                  variant="secondary"
                  disabled={busy || !featureEnabled}
                  onClick={() => handleSaveRule(r)}
                  className="text-xs px-2.5 py-1"
                >
                  Save
                </LedgerButton>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Delivery Retry Log (Collapsible in Simple View) */}
      <section
        aria-labelledby="delivery-log-heading"
        className="border bg-[var(--paper)] p-5 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="delivery-log-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            {viewMode === "simple"
              ? `04 // NOTIFICATION DELIVERY HISTORY (${deliveries.length})`
              : `04 // DELIVERY LOG (${deliveries.length})`}
          </h2>
          {viewMode === "simple" && (
            <button
              type="button"
              aria-expanded={showDeliveryLog}
              onClick={() => setShowDeliveryLog((prev) => !prev)}
              className="border px-2.5 py-1 font-mono-ledger text-[11px] uppercase hover:bg-[var(--paper-elevated)] cursor-pointer"
            >
              {showDeliveryLog ? "Hide log ▴" : "View delivery log ▾"}
            </button>
          )}
        </div>

        {(viewMode === "developer" || showDeliveryLog) && (
          <div className="border-t pt-3 overflow-x-auto">
            <table className="w-full text-left border-collapse font-mono-ledger text-xs">
              <thead>
                <tr className="border-b text-[var(--ink-muted)] uppercase">
                  <th className="py-2 pr-3">Channel</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Attempts</th>
                  <th className="py-2 pr-3">HTTP</th>
                  <th className="py-2">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {deliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 pr-3 uppercase">{d.channel_type}</td>
                    <td className="py-2 pr-3">{d.status}</td>
                    <td className="py-2 pr-3">{d.attempt_count}</td>
                    <td className="py-2 pr-3">{d.http_status ?? "—"}</td>
                    <td className="py-2 text-[var(--ink-muted)]">
                      {d.error_message ?? "Delivered"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
