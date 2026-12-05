"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { LedgerButton } from "@/components/ledger/LedgerPrimitives";

interface GitHubStatusResponse {
  featureEnabled: boolean;
  oauthConfigured: boolean;
  requestedPermissions: string[];
  integration: {
    id: string;
    account_login: string;
    auth_mode: string;
    scopes: string[];
    status: "connected" | "revoked" | "error";
    last_error: string | null;
    updated_at: string;
  } | null;
  projects: Array<{
    id: string;
    name: string;
    origin: string;
    normalized_host: string;
  }>;
  repoLinks: Array<{
    id: string;
    project_id: string;
    full_name: string;
    is_private: boolean;
    default_labels: string[];
  }>;
  recentWebhooks: Array<{
    id: string;
    repo_full_name: string | null;
    event_type: string;
    action: string | null;
    issue_number: number | null;
    processing_status: string;
    received_at: string;
  }>;
}

interface RepoOption {
  id: number;
  fullName: string;
  isPrivate: boolean;
  htmlUrl: string;
}

export function GitHubIntegrationPanel() {
  const [status, setStatus] = useState<GitHubStatusResponse | null>(null);
  const [repos, setRepos] = useState<RepoOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingRepos, setLoadingRepos] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showTokenConnect, setShowTokenConnect] = useState(false);
  const [accessToken, setAccessToken] = useState("");
  const [webhookSecret, setWebhookSecret] = useState("");
  const [includePrivateOAuth, setIncludePrivateOAuth] = useState(false);
  const [selectedRepoByProject, setSelectedRepoByProject] = useState<
    Record<string, string>
  >({});
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const applyStatusResponse = useCallback(async (res: Response) => {
    if (res.status === 401) {
      setStatus(null);
      return;
    }
    const data = (await res.json()) as GitHubStatusResponse;
    setStatus(data);

    const initialMap: Record<string, string> = {};
    for (const link of data.repoLinks ?? []) {
      initialMap[link.project_id] = link.full_name;
    }
    setSelectedRepoByProject(initialMap);

    if (data.integration?.status === "connected") {
      setLoadingRepos(true);
      const reposRes = await fetch("/api/integrations/github/repos");
      if (reposRes.ok) {
        const repoPayload = (await reposRes.json()) as { repos: RepoOption[] };
        setRepos(repoPayload.repos ?? []);
      }
      setLoadingRepos(false);
    } else {
      setRepos([]);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/integrations/github");
      await applyStatusResponse(res);
    } catch {
      setErrorMsg("Unable to load GitHub integration status.");
    } finally {
      setLoading(false);
    }
  }, [applyStatusResponse]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/integrations/github")
      .then(async (res) => {
        if (!cancelled) {
          await applyStatusResponse(res);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setErrorMsg("Unable to load GitHub integration status.");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [applyStatusResponse]);

  async function handleStartOAuth() {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch("/api/integrations/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "oauth_start",
          includePrivateRepos: includePrivateOAuth,
        }),
      });
      const json = (await res.json()) as { authorizeUrl?: string; happened?: string };
      if (!res.ok || !json.authorizeUrl) {
        setErrorMsg(
          json.happened ||
            "OAuth app start unavailable; use scoped token connect below."
        );
        setShowTokenConnect(true);
        return;
      }
      window.location.assign(json.authorizeUrl);
    } finally {
      setBusy(false);
    }
  }

  async function handleTokenConnect(e: FormEvent) {
    e.preventDefault();
    if (!accessToken.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch("/api/integrations/github", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "connect_token",
          accessToken: accessToken.trim(),
          authMode: "app",
          webhookSecret: webhookSecret.trim() || null,
        }),
      });
      const json = (await res.json()) as {
        integration?: { account_login: string };
        happened?: string;
      };
      if (!res.ok) {
        setErrorMsg(json.happened || "Could not verify GitHub token.");
        return;
      }
      setAccessToken("");
      setWebhookSecret("");
      setShowTokenConnect(false);
      setNotice(`Connected GitHub account @${json.integration?.account_login}.`);
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function handleDisconnect() {
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch("/api/integrations/github", { method: "DELETE" });
      if (!res.ok) {
        setErrorMsg("Failed to disconnect GitHub integration.");
        return;
      }
      setNotice("Disconnected GitHub and wiped all stored encrypted tokens.");
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveRepoMapping(projectId: string) {
    const repoFullName = selectedRepoByProject[projectId]?.trim();
    if (!repoFullName) {
      setErrorMsg("Select or enter owner/repo before saving mapping.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const res = await fetch("/api/integrations/github/repos", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId, repoFullName }),
      });
      const json = (await res.json()) as {
        repoLink?: { full_name: string; is_private: boolean };
        happened?: string;
      };
      if (!res.ok) {
        setErrorMsg(json.happened || "Failed to map repository.");
        return;
      }
      setNotice(
        `Mapped project to ${json.repoLink?.full_name} (${json.repoLink?.is_private ? "private" : "public"}).`
      );
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }

  const isConnected = status?.integration?.status === "connected";

  return (
    <section
      aria-labelledby="github-integration-heading"
      className="border bg-[var(--paper)] p-5 space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b pb-3">
        <div>
          <h2 id="github-integration-heading" className="text-base font-semibold">
            GitHub Issues Integration (User OAuth / App)
          </h2>
          <p className="text-xs text-[var(--ink-muted)] mt-0.5 max-w-[65ch]">
            Connect your own GitHub account with least-privilege permissions (
            <span className="font-mono-ledger">issues:write</span>,{" "}
            <span className="font-mono-ledger">metadata:read</span>). One repository
            maps per project; closed GitHub issues return as{" "}
            <span className="font-mono-ledger">awaiting_verification</span> until
            verified live.
          </p>
        </div>

        {status && (
          <span
            className={`font-mono-ledger text-[10px] uppercase px-2 py-1 border ${
              isConnected
                ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--paper)]"
                : "border-[var(--ink-muted)] text-[var(--ink-muted)]"
            }`}
          >
            {isConnected
              ? `CONNECTED: @${status.integration?.account_login}`
              : "DISCONNECTED"}
          </span>
        )}
      </div>

      {loading ? (
        <p className="font-mono-ledger text-xs text-[var(--ink-muted)]">
          Loading GitHub integration state...
        </p>
      ) : !status ? (
        <p className="text-xs text-[var(--ink-muted)]">
          Sign in to connect your GitHub account and map project repositories.
        </p>
      ) : !status.featureEnabled ? (
        <p className="text-xs text-[var(--signal)] font-mono-ledger">
          GitHub Issues integration is currently disabled by feature flag
          (`github-issues-enabled`).
        </p>
      ) : (
        <div className="space-y-5">
          {notice && (
            <p
              role="status"
              className="border border-[var(--ink)] bg-[var(--paper-elevated)] px-3 py-2 text-xs font-mono-ledger"
            >
              {notice}
            </p>
          )}
          {errorMsg && (
            <p
              role="alert"
              className="border border-[var(--signal)] bg-[var(--paper-elevated)] px-3 py-2 text-xs text-[var(--signal)]"
            >
              {errorMsg}
            </p>
          )}

          {/* Connect / Disconnect Controls */}
          <div className="flex flex-wrap items-center gap-3">
            {status.oauthConfigured && (
              <>
                <LedgerButton
                  variant={isConnected ? "secondary" : "primary"}
                  disabled={busy}
                  onClick={handleStartOAuth}
                >
                  {isConnected
                    ? "Reconnect via GitHub OAuth"
                    : "Connect GitHub (OAuth)"}
                </LedgerButton>
                <label className="flex items-center gap-1.5 text-xs text-[var(--ink-muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includePrivateOAuth}
                    onChange={(e) => setIncludePrivateOAuth(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--signal)]"
                  />
                  Include private repos (`repo` scope)
                </label>
              </>
            )}

            <LedgerButton
              variant="secondary"
              disabled={busy}
              onClick={() => setShowTokenConnect((v) => !v)}
            >
              {showTokenConnect ? "Hide Token Form" : "Connect with Fine-Grained Token"}
            </LedgerButton>

            {isConnected && (
              <LedgerButton
                variant="secondary"
                disabled={busy}
                onClick={handleDisconnect}
              >
                Disconnect &amp; Wipe Tokens
              </LedgerButton>
            )}
          </div>

          {showTokenConnect && (
            <form
              onSubmit={handleTokenConnect}
              className="border bg-[var(--paper-elevated)] p-4 space-y-3"
            >
              <p className="text-xs text-[var(--ink-muted)]">
                Provide your own GitHub fine-grained token (only{" "}
                <span className="font-mono-ledger">Issues: Read and write</span> +{" "}
                <span className="font-mono-ledger">Metadata: Read-only</span>). Tokens
                are encrypted at rest with AES-256-GCM and wiped on disconnect.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs">
                  <span className="font-mono-ledger uppercase text-[10px] text-[var(--ink-muted)]">
                    GitHub Personal / Installation Token
                  </span>
                  <input
                    type="password"
                    required
                    value={accessToken}
                    onChange={(e) => setAccessToken(e.target.value)}
                    placeholder="github_pat_..."
                    className="w-full min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 font-mono-ledger text-xs"
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-mono-ledger uppercase text-[10px] text-[var(--ink-muted)]">
                    Webhook Secret (optional, for HMAC verification)
                  </span>
                  <input
                    type="password"
                    value={webhookSecret}
                    onChange={(e) => setWebhookSecret(e.target.value)}
                    placeholder="whsec_..."
                    className="w-full min-h-[38px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 font-mono-ledger text-xs"
                  />
                </label>
              </div>
              <LedgerButton type="submit" variant="primary" disabled={busy}>
                {busy ? "Verifying Token..." : "Verify & Save Encrypted Connection"}
              </LedgerButton>
            </form>
          )}

          {/* Project -> 1 Repository Mapping Table */}
          <div className="space-y-2 pt-2 border-t">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                Project Repository Mappings (1 Repo Per Project)
              </h3>
              {loadingRepos && (
                <span className="font-mono-ledger text-[10px] text-[var(--ink-muted)]">
                  Fetching accessible repositories...
                </span>
              )}
            </div>

            {status.projects.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)]">
                No projects yet. Run an inspection or create a project in `/projects`.
              </p>
            ) : (
              <div className="divide-y border">
                {status.projects.map((proj) => {
                  const currentLink = status.repoLinks.find(
                    (l) => l.project_id === proj.id
                  );
                  const value = selectedRepoByProject[proj.id] ?? "";
                  return (
                    <div
                      key={proj.id}
                      className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{proj.name}</p>
                        <p className="font-mono-ledger text-[11px] text-[var(--ink-muted)] truncate">
                          {proj.normalized_host}
                        </p>
                        {currentLink && (
                          <span className="inline-block mt-1 font-mono-ledger text-[10px] uppercase border px-1.5 py-0.5">
                            {currentLink.full_name} ·{" "}
                            {currentLink.is_private
                              ? "Private"
                              : "Public (Warns on export)"}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {repos.length > 0 ? (
                          <select
                            aria-label={`GitHub repository for ${proj.name}`}
                            value={value}
                            onChange={(e) =>
                              setSelectedRepoByProject((prev) => ({
                                ...prev,
                                [proj.id]: e.target.value,
                              }))
                            }
                            className="min-h-[36px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 font-mono-ledger text-xs min-w-[210px]"
                          >
                            <option value="">Select repository...</option>
                            {repos.map((r) => (
                              <option key={r.fullName} value={r.fullName}>
                                {r.fullName} ({r.isPrivate ? "private" : "public"})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            type="text"
                            aria-label={`GitHub repository owner/name for ${proj.name}`}
                            value={value}
                            onChange={(e) =>
                              setSelectedRepoByProject((prev) => ({
                                ...prev,
                                [proj.id]: e.target.value,
                              }))
                            }
                            placeholder="owner/repo"
                            disabled={!isConnected}
                            className="min-h-[36px] border border-[var(--ink)] bg-[var(--paper-elevated)] px-2 font-mono-ledger text-xs min-w-[200px]"
                          />
                        )}
                        <LedgerButton
                          variant="secondary"
                          disabled={busy || !isConnected}
                          onClick={() => handleSaveRepoMapping(proj.id)}
                        >
                          Save Mapping
                        </LedgerButton>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Webhook Delivery Log */}
          {status.recentWebhooks.length > 0 && (
            <div className="space-y-2 pt-2 border-t">
              <h3 className="font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)]">
                Recent Verified &amp; Rejected Webhook Deliveries
              </h3>
              <ul className="divide-y border text-xs font-mono-ledger">
                {status.recentWebhooks.slice(0, 5).map((ev) => (
                  <li
                    key={ev.id}
                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <span>
                      {ev.repo_full_name || "unknown-repo"} · {ev.event_type}
                      {ev.action ? `.${ev.action}` : ""}
                      {ev.issue_number ? ` #${ev.issue_number}` : ""}
                    </span>
                    <span
                      className={`text-[10px] uppercase px-1.5 py-0.5 border ${
                        ev.processing_status === "rejected_forged"
                          ? "border-[var(--signal)] text-[var(--signal)]"
                          : "border-[var(--ink)]/50 text-[var(--ink-muted)]"
                      }`}
                    >
                      {ev.processing_status}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
