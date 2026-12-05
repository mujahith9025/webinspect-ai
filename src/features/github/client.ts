import type { SupabaseClient } from "@supabase/supabase-js";
import { isGitHubIssuesEnabled } from "@/flags";
import {
  decryptChannelSecret,
  encryptChannelSecret,
} from "@/features/notifications/crypto";
import {
  buildGitHubIssueDraft,
  type ExportableFindingInput,
  type GitHubIssueDraft,
  type IssueRewriteGeneratorFn,
} from "@/features/github/formatter";

export type FetchLike = typeof fetch;

export const MINIMAL_GITHUB_APP_PERMISSIONS = [
  "issues:write",
  "metadata:read",
] as const;
export const DEFAULT_GITHUB_OAUTH_SCOPE = "public_repo";

export type GitHubFailureCode =
  | "feature_disabled"
  | "not_connected"
  | "access_revoked"
  | "rate_limited"
  | "repo_not_mapped"
  | "repo_deleted"
  | "public_repo_confirmation_required"
  | "validation_error"
  | "upstream_error";

export class GitHubIntegrationError extends Error {
  readonly code: GitHubFailureCode;
  readonly statusCode: number;
  readonly retryAfterSeconds?: number;
  readonly resetAtIso?: string;

  constructor(
    code: GitHubFailureCode,
    message: string,
    statusCode: number,
    meta?: { retryAfterSeconds?: number; resetAtIso?: string }
  ) {
    super(message);
    this.name = "GitHubIntegrationError";
    this.code = code;
    this.statusCode = statusCode;
    this.retryAfterSeconds = meta?.retryAfterSeconds;
    this.resetAtIso = meta?.resetAtIso;
  }
}

export interface GitHubRepoSummary {
  id: number;
  owner: string;
  name: string;
  fullName: string;
  isPrivate: boolean;
  htmlUrl: string;
  permissions: {
    pull: boolean;
    push: boolean;
    admin: boolean;
  };
}

export interface StoredIntegrationRow {
  id: string;
  user_id: string;
  provider: "github";
  account_login: string;
  account_id: string | null;
  installation_id: string | null;
  auth_mode: "oauth" | "app" | "connector";
  scopes: string[];
  encrypted_access_token: string | null;
  encrypted_refresh_token: string | null;
  webhook_secret_encrypted: string | null;
  status: "connected" | "revoked" | "error";
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface StoredRepoLinkRow {
  id: string;
  user_id: string;
  project_id: string;
  integration_id: string;
  repo_owner: string;
  repo_name: string;
  full_name: string;
  is_private: boolean;
  default_labels: string[];
  warn_public_confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BatchExportItemResult {
  ruleId: string;
  findingIds: string[];
  fingerprint: string;
  outcome: "created" | "deduplicated" | "failed";
  issueNumber: number | null;
  issueUrl: string | null;
  issueTitle: string;
  aiRewritten: boolean;
  errorCode?: GitHubFailureCode;
  errorMessage?: string;
}

export interface BatchExportSummary {
  repoFullName: string;
  repoIsPrivate: boolean;
  createdCount: number;
  deduplicatedCount: number;
  failedCount: number;
  results: BatchExportItemResult[];
}

export function getGitHubApiBaseUrl(): string {
  return (process.env.GITHUB_API_BASE_URL?.trim() || "https://api.github.com").replace(
    /\/+$/,
    ""
  );
}

export function getGitHubOAuthAuthorizeUrl(params: {
  state: string;
  redirectUri: string;
  includePrivateRepos?: boolean;
}): string | null {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const appSlug = process.env.GITHUB_APP_SLUG?.trim();
  if (!clientId && !appSlug) {
    return null;
  }

  if (appSlug && !clientId) {
    const url = new URL(
      `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new`
    );
    url.searchParams.set("state", params.state);
    return url.toString();
  }

  const oauthBase = (
    process.env.GITHUB_OAUTH_BASE_URL?.trim() || "https://github.com/login/oauth"
  ).replace(/\/+$/, "");

  const url = new URL(`${oauthBase}/authorize`);
  url.searchParams.set("client_id", clientId!);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  url.searchParams.set(
    "scope",
    params.includePrivateRepos
      ? "repo"
      : process.env.GITHUB_OAUTH_SCOPE?.trim() || DEFAULT_GITHUB_OAUTH_SCOPE
  );
  return url.toString();
}

function parseGitHubErrorResponse(
  status: number,
  headers: Headers,
  bodyText: string
): GitHubIntegrationError {
  const remaining = headers.get("x-ratelimit-remaining");
  const resetRaw = headers.get("x-ratelimit-reset");
  const retryAfterRaw = headers.get("retry-after");

  let message = `GitHub API returned HTTP ${status}.`;
  try {
    const parsed = JSON.parse(bodyText) as { message?: string };
    if (parsed.message) {
      message = parsed.message;
    }
  } catch {
    if (bodyText.trim()) {
      message = bodyText.trim().slice(0, 240);
    }
  }

  if (status === 429 || (status === 403 && remaining === "0")) {
    const resetEpoch = resetRaw ? Number.parseInt(resetRaw, 10) : NaN;
    const resetAtIso = Number.isFinite(resetEpoch)
      ? new Date(resetEpoch * 1000).toISOString()
      : undefined;
    const retryAfterSeconds = retryAfterRaw
      ? Number.parseInt(retryAfterRaw, 10)
      : Number.isFinite(resetEpoch)
        ? Math.max(1, resetEpoch - Math.floor(Date.now() / 1000))
        : 60;
    return new GitHubIntegrationError(
      "rate_limited",
      `GitHub API rate limit reached${resetAtIso ? ` (resets at ${resetAtIso})` : ""}.`,
      429,
      { retryAfterSeconds, resetAtIso }
    );
  }

  if (status === 401 || status === 403) {
    return new GitHubIntegrationError(
      "access_revoked",
      `GitHub token rejected or missing required issues:write permission (${message}).`,
      status
    );
  }

  if (status === 404 || status === 410) {
    return new GitHubIntegrationError(
      "repo_deleted",
      `Target GitHub repository was not found or deleted (${message}).`,
      404
    );
  }

  if (status === 422) {
    return new GitHubIntegrationError(
      "validation_error",
      `GitHub rejected issue payload: ${message}`,
      422
    );
  }

  return new GitHubIntegrationError(
    "upstream_error",
    message,
    status >= 500 ? 502 : status
  );
}

async function githubFetchJson<T>(
  pathOrUrl: string,
  accessToken: string,
  options?: {
    method?: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    fetchFn?: FetchLike;
    apiBaseUrl?: string;
  }
): Promise<T> {
  const fetchFn = options?.fetchFn ?? fetch;
  const baseUrl = (options?.apiBaseUrl ?? getGitHubApiBaseUrl()).replace(/\/+$/, "");
  const targetUrl = pathOrUrl.startsWith("http")
    ? pathOrUrl
    : `${baseUrl}${pathOrUrl.startsWith("/") ? "" : "/"}${pathOrUrl}`;

  const response = await fetchFn(targetUrl, {
    method: options?.method ?? "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "WebInspect-AI/2.0",
      ...(options?.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(options?.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await response.text();
  if (!response.ok) {
    throw parseGitHubErrorResponse(response.status, response.headers, text);
  }

  if (!text.trim()) {
    return {} as T;
  }
  return JSON.parse(text) as T;
}

export async function exchangeGitHubOAuthCode(
  code: string,
  options?: { fetchFn?: FetchLike; oauthBaseUrl?: string }
): Promise<{ accessToken: string; scope: string[]; tokenType: string }> {
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();
  if (!clientId || !clientSecret) {
    throw new GitHubIntegrationError(
      "validation_error",
      "GitHub OAuth app credentials are not configured on this deployment.",
      400
    );
  }

  const fetchFn = options?.fetchFn ?? fetch;
  const oauthBase = (
    options?.oauthBaseUrl ??
    process.env.GITHUB_OAUTH_BASE_URL?.trim() ??
    "https://github.com/login/oauth"
  ).replace(/\/+$/, "");

  const res = await fetchFn(`${oauthBase}/access_token`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
    }),
  });

  const payload = (await res.json()) as {
    access_token?: string;
    scope?: string;
    token_type?: string;
    error?: string;
    error_description?: string;
  };

  if (!res.ok || !payload.access_token) {
    throw new GitHubIntegrationError(
      "access_revoked",
      payload.error_description ||
        payload.error ||
        "GitHub OAuth code exchange failed.",
      401
    );
  }

  return {
    accessToken: payload.access_token,
    scope: (payload.scope ?? "")
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean),
    tokenType: payload.token_type ?? "bearer",
  };
}

export async function fetchGitHubViewerProfile(
  accessToken: string,
  options?: { fetchFn?: FetchLike; apiBaseUrl?: string }
): Promise<{ id: string; login: string }> {
  const viewer = await githubFetchJson<{ id?: number | string; login?: string }>(
    "/user",
    accessToken,
    options
  );
  if (!viewer.login) {
    throw new GitHubIntegrationError(
      "access_revoked",
      "Unable to identify authenticated GitHub account from token.",
      401
    );
  }
  return {
    id: String(viewer.id ?? ""),
    login: viewer.login,
  };
}

export async function connectGitHubIntegration(
  admin: SupabaseClient,
  params: {
    userId: string;
    accessToken: string;
    authMode?: "oauth" | "app" | "connector";
    installationId?: string | null;
    scopes?: string[];
    webhookSecret?: string | null;
    fetchFn?: FetchLike;
    apiBaseUrl?: string;
  }
): Promise<
  Omit<
    StoredIntegrationRow,
    "encrypted_access_token" | "encrypted_refresh_token" | "webhook_secret_encrypted"
  >
> {
  const enabled = await isGitHubIssuesEnabled();
  if (!enabled) {
    throw new GitHubIntegrationError(
      "feature_disabled",
      "GitHub Issues integration is currently disabled by feature flag.",
      503
    );
  }

  const profile = await fetchGitHubViewerProfile(params.accessToken, {
    fetchFn: params.fetchFn,
    apiBaseUrl: params.apiBaseUrl,
  });

  const encryptedAccessToken = encryptChannelSecret(params.accessToken.trim());
  const encryptedWebhookSecret = params.webhookSecret?.trim()
    ? encryptChannelSecret(params.webhookSecret.trim())
    : null;

  const scopes =
    params.scopes && params.scopes.length > 0
      ? params.scopes
      : [...MINIMAL_GITHUB_APP_PERMISSIONS];

  const { data, error } = await admin
    .from("integrations")
    .upsert(
      {
        user_id: params.userId,
        provider: "github",
        account_login: profile.login,
        account_id: profile.id || null,
        installation_id: params.installationId ?? null,
        auth_mode: params.authMode ?? "oauth",
        scopes,
        encrypted_access_token: encryptedAccessToken,
        encrypted_refresh_token: null,
        ...(encryptedWebhookSecret
          ? { webhook_secret_encrypted: encryptedWebhookSecret }
          : {}),
        status: "connected",
        last_error: null,
      },
      { onConflict: "user_id,provider" }
    )
    .select(
      "id, user_id, provider, account_login, account_id, installation_id, auth_mode, scopes, status, last_error, created_at, updated_at"
    )
    .single();

  if (error || !data) {
    throw new GitHubIntegrationError(
      "upstream_error",
      error?.message ?? "Failed to save encrypted GitHub integration.",
      500
    );
  }

  return data;
}

export async function disconnectGitHubIntegration(
  admin: SupabaseClient,
  userId: string,
  options?: { fetchFn?: FetchLike }
): Promise<{ disconnected: boolean; remoteGrantRevoked: boolean }> {
  const { data: existing } = await admin
    .from("integrations")
    .select("id, encrypted_access_token, auth_mode")
    .eq("user_id", userId)
    .eq("provider", "github")
    .maybeSingle();

  let remoteGrantRevoked = false;
  const rawToken = decryptChannelSecret(existing?.encrypted_access_token);
  const clientId = process.env.GITHUB_CLIENT_ID?.trim();
  const clientSecret = process.env.GITHUB_CLIENT_SECRET?.trim();

  if (rawToken && clientId && clientSecret && existing?.auth_mode === "oauth") {
    try {
      const fetchFn = options?.fetchFn ?? fetch;
      const basicAuth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
      const res = await fetchFn(
        `${getGitHubApiBaseUrl()}/applications/${encodeURIComponent(clientId)}/grant`,
        {
          method: "DELETE",
          headers: {
            Authorization: `Basic ${basicAuth}`,
            Accept: "application/vnd.github+json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ access_token: rawToken }),
        }
      );
      remoteGrantRevoked = res.ok || res.status === 404;
    } catch {
      remoteGrantRevoked = false;
    }
  }

  const { error } = await admin
    .from("integrations")
    .update({
      encrypted_access_token: null,
      encrypted_refresh_token: null,
      webhook_secret_encrypted: null,
      status: "revoked",
      last_error: "Disconnected by user; tokens wiped.",
    })
    .eq("user_id", userId)
    .eq("provider", "github");

  if (error) {
    throw new GitHubIntegrationError(
      "upstream_error",
      `Failed to wipe GitHub tokens: ${error.message}`,
      500
    );
  }

  return {
    disconnected: Boolean(existing),
    remoteGrantRevoked,
  };
}

async function getActiveUserGitHubToken(
  admin: SupabaseClient,
  userId: string
): Promise<{ integration: StoredIntegrationRow; accessToken: string }> {
  const enabled = await isGitHubIssuesEnabled();
  if (!enabled) {
    throw new GitHubIntegrationError(
      "feature_disabled",
      "GitHub Issues integration is currently disabled by feature flag.",
      503
    );
  }

  const { data: integration, error } = await admin
    .from("integrations")
    .select("*")
    .eq("user_id", userId)
    .eq("provider", "github")
    .maybeSingle<StoredIntegrationRow>();

  if (error || !integration) {
    throw new GitHubIntegrationError(
      "not_connected",
      "Connect your GitHub account before exporting issues or listing repositories.",
      400
    );
  }

  if (integration.status !== "connected" || !integration.encrypted_access_token) {
    throw new GitHubIntegrationError(
      "access_revoked",
      "GitHub connection is disconnected or revoked. Reconnect your GitHub account.",
      401
    );
  }

  const accessToken = decryptChannelSecret(integration.encrypted_access_token);
  if (!accessToken) {
    throw new GitHubIntegrationError(
      "access_revoked",
      "Stored GitHub token could not be decrypted. Reconnect your GitHub account.",
      401
    );
  }

  return { integration, accessToken };
}

export async function listUserGitHubRepos(
  admin: SupabaseClient,
  userId: string,
  options?: { fetchFn?: FetchLike; apiBaseUrl?: string }
): Promise<GitHubRepoSummary[]> {
  const { integration, accessToken } = await getActiveUserGitHubToken(admin, userId);

  try {
    const rawRepos = await githubFetchJson<
      Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        html_url: string;
        owner?: { login?: string };
        permissions?: { pull?: boolean; push?: boolean; admin?: boolean };
      }>
    >(
      "/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member",
      accessToken,
      options
    );

    return rawRepos.map((repo) => ({
      id: repo.id,
      owner: repo.owner?.login || repo.full_name.split("/")[0] || "",
      name: repo.name,
      fullName: repo.full_name,
      isPrivate: Boolean(repo.private),
      htmlUrl: repo.html_url,
      permissions: {
        pull: Boolean(repo.permissions?.pull ?? true),
        push: Boolean(repo.permissions?.push ?? true),
        admin: Boolean(repo.permissions?.admin ?? false),
      },
    }));
  } catch (err) {
    if (err instanceof GitHubIntegrationError && err.code === "access_revoked") {
      await admin
        .from("integrations")
        .update({ status: "revoked", last_error: err.message })
        .eq("id", integration.id);
    }
    throw err;
  }
}

export async function upsertProjectRepoLink(
  admin: SupabaseClient,
  params: {
    userId: string;
    projectId: string;
    repoFullName: string;
    defaultLabels?: string[];
    fetchFn?: FetchLike;
    apiBaseUrl?: string;
  }
): Promise<StoredRepoLinkRow> {
  const [owner, name] = params.repoFullName.trim().split("/");
  if (!owner || !name || params.repoFullName.trim().split("/").length !== 2) {
    throw new GitHubIntegrationError(
      "validation_error",
      "Repository name must use owner/repo format.",
      400
    );
  }

  const { data: project, error: projectError } = await admin
    .from("projects")
    .select("id")
    .eq("id", params.projectId)
    .eq("user_id", params.userId)
    .maybeSingle();

  if (projectError || !project) {
    throw new GitHubIntegrationError(
      "validation_error",
      "Project not found for user.",
      404
    );
  }

  const { integration, accessToken } = await getActiveUserGitHubToken(
    admin,
    params.userId
  );
  const repo = await githubFetchJson<{
    full_name: string;
    name: string;
    private: boolean;
    owner?: { login?: string };
  }>(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`, accessToken, {
    fetchFn: params.fetchFn,
    apiBaseUrl: params.apiBaseUrl,
  });

  const cleanLabels = Array.from(
    new Set(
      (params.defaultLabels && params.defaultLabels.length > 0
        ? params.defaultLabels
        : ["webinspect-ai"]
      )
        .map((label) => label.trim())
        .filter(Boolean)
    )
  ).slice(0, 6);

  const { data: saved, error } = await admin
    .from("repo_links")
    .upsert(
      {
        user_id: params.userId,
        project_id: params.projectId,
        integration_id: integration.id,
        repo_owner: repo.owner?.login || owner,
        repo_name: repo.name || name,
        full_name: repo.full_name || `${owner}/${name}`,
        is_private: Boolean(repo.private),
        default_labels: cleanLabels,
      },
      { onConflict: "project_id" }
    )
    .select("*")
    .single<StoredRepoLinkRow>();

  if (error || !saved) {
    throw new GitHubIntegrationError(
      "upstream_error",
      error?.message ?? "Failed to save project repository mapping.",
      500
    );
  }

  return saved;
}

function groupFindingsForExport(
  findings: ExportableFindingInput[],
  mode: "single" | "grouped" | "batch"
): Array<{ ruleId: string; items: ExportableFindingInput[] }> {
  if (mode === "single") {
    return findings[0] ? [{ ruleId: findings[0].ruleId, items: [findings[0]] }] : [];
  }

  const byRule = new Map<string, ExportableFindingInput[]>();
  for (const item of findings) {
    const existing = byRule.get(item.ruleId);
    if (existing) {
      existing.push(item);
    } else {
      byRule.set(item.ruleId, [item]);
    }
  }
  return Array.from(byRule.entries()).map(([ruleId, items]) => ({ ruleId, items }));
}

export async function buildBatchIssuePreviews(params: {
  findings: ExportableFindingInput[];
  mode: "single" | "grouped" | "batch";
  requestOrigin?: string;
  aiRewrite?: boolean;
  defaultLabels?: string[];
  aiGenerator?: IssueRewriteGeneratorFn;
}): Promise<GitHubIssueDraft[]> {
  const groups = groupFindingsForExport(params.findings, params.mode);
  const drafts: GitHubIssueDraft[] = [];
  for (const group of groups) {
    drafts.push(
      await buildGitHubIssueDraft({
        findings: group.items,
        requestOrigin: params.requestOrigin,
        aiRewrite: params.aiRewrite,
        defaultLabels: params.defaultLabels,
        aiGenerator: params.aiGenerator,
      })
    );
  }
  return drafts;
}

export async function exportFindingsToGitHub(
  admin: SupabaseClient,
  params: {
    userId: string;
    projectId: string;
    findings: ExportableFindingInput[];
    mode: "single" | "grouped" | "batch";
    confirmPublicRepoExport?: boolean;
    aiRewrite?: boolean;
    requestOrigin?: string;
    fetchFn?: FetchLike;
    apiBaseUrl?: string;
    aiGenerator?: IssueRewriteGeneratorFn;
  }
): Promise<BatchExportSummary> {
  const { integration, accessToken } = await getActiveUserGitHubToken(
    admin,
    params.userId
  );

  const { data: repoLink, error: repoError } = await admin
    .from("repo_links")
    .select("*")
    .eq("user_id", params.userId)
    .eq("project_id", params.projectId)
    .maybeSingle<StoredRepoLinkRow>();

  if (repoError || !repoLink) {
    throw new GitHubIntegrationError(
      "repo_not_mapped",
      "Map this project to a GitHub repository before exporting findings.",
      400
    );
  }

  // Always check explicit confirmation before pushing private audit data to a public repository.
  if (!repoLink.is_private && !params.confirmPublicRepoExport) {
    throw new GitHubIntegrationError(
      "public_repo_confirmation_required",
      `Target repository ${repoLink.full_name} is PUBLIC. Confirm that you want to publish audit evidence before creating issues.`,
      409
    );
  }

  if (
    !repoLink.is_private &&
    params.confirmPublicRepoExport &&
    !repoLink.warn_public_confirmed_at
  ) {
    await admin
      .from("repo_links")
      .update({ warn_public_confirmed_at: new Date().toISOString() })
      .eq("id", repoLink.id);
  }

  const drafts = await buildBatchIssuePreviews({
    findings: params.findings,
    mode: params.mode,
    requestOrigin: params.requestOrigin,
    aiRewrite: params.aiRewrite,
    defaultLabels: repoLink.default_labels,
    aiGenerator: params.aiGenerator,
  });

  const groups = groupFindingsForExport(params.findings, params.mode);
  const results: BatchExportItemResult[] = [];
  let createdCount = 0;
  let deduplicatedCount = 0;
  let failedCount = 0;

  for (let i = 0; i < drafts.length; i += 1) {
    const draft = drafts[i];
    const group = groups[i];
    const findingIds = group.items.map((item) => item.findingId);
    const primaryFindingId = group.items[0]?.findingId ?? null;

    // Fingerprint deduplication check BEFORE touching GitHub API.
    const { data: existingLink } = await admin
      .from("issue_links")
      .select("id, github_issue_number, github_issue_url, issue_title, sync_status")
      .eq("project_id", params.projectId)
      .eq("fingerprint", draft.fingerprint)
      .maybeSingle();

    if (existingLink && existingLink.sync_status !== "repo_deleted") {
      deduplicatedCount += 1;
      results.push({
        ruleId: draft.ruleId,
        findingIds,
        fingerprint: draft.fingerprint,
        outcome: "deduplicated",
        issueNumber: existingLink.github_issue_number,
        issueUrl: existingLink.github_issue_url,
        issueTitle: existingLink.issue_title,
        aiRewritten: draft.aiRewritten,
      });
      continue;
    }

    try {
      const createdIssue = await githubFetchJson<{
        id?: number;
        number: number;
        html_url: string;
        title?: string;
        state?: "open" | "closed";
      }>(
        `/repos/${encodeURIComponent(repoLink.repo_owner)}/${encodeURIComponent(repoLink.repo_name)}/issues`,
        accessToken,
        {
          method: "POST",
          body: {
            title: draft.title,
            body: draft.body,
            labels: draft.labels,
          },
          fetchFn: params.fetchFn,
          apiBaseUrl: params.apiBaseUrl,
        }
      );

      const { error: insertError } = await admin.from("issue_links").upsert(
        {
          user_id: params.userId,
          project_id: params.projectId,
          repo_link_id: repoLink.id,
          finding_id: primaryFindingId,
          rule_id: draft.ruleId,
          fingerprint: draft.fingerprint,
          github_issue_number: createdIssue.number,
          github_issue_id: createdIssue.id ?? null,
          github_issue_url: createdIssue.html_url,
          issue_title: createdIssue.title || draft.title,
          issue_state: createdIssue.state === "closed" ? "closed" : "open",
          sync_status: "linked",
          ai_rewritten: draft.aiRewritten,
        },
        { onConflict: "project_id,fingerprint" }
      );

      if (insertError) {
        throw new GitHubIntegrationError("upstream_error", insertError.message, 500);
      }

      createdCount += 1;
      results.push({
        ruleId: draft.ruleId,
        findingIds,
        fingerprint: draft.fingerprint,
        outcome: "created",
        issueNumber: createdIssue.number,
        issueUrl: createdIssue.html_url,
        issueTitle: createdIssue.title || draft.title,
        aiRewritten: draft.aiRewritten,
      });
    } catch (err) {
      const ghErr =
        err instanceof GitHubIntegrationError
          ? err
          : new GitHubIntegrationError(
              "upstream_error",
              err instanceof Error ? err.message : "Failed to create GitHub issue.",
              502
            );

      if (ghErr.code === "access_revoked") {
        await admin
          .from("integrations")
          .update({ status: "revoked", last_error: ghErr.message })
          .eq("id", integration.id);
        await admin
          .from("issue_links")
          .update({ sync_status: "access_revoked" })
          .eq("repo_link_id", repoLink.id);
      } else if (ghErr.code === "repo_deleted") {
        await admin
          .from("issue_links")
          .update({ sync_status: "repo_deleted" })
          .eq("repo_link_id", repoLink.id);
      }

      failedCount += 1;
      results.push({
        ruleId: draft.ruleId,
        findingIds,
        fingerprint: draft.fingerprint,
        outcome: "failed",
        issueNumber: null,
        issueUrl: null,
        issueTitle: draft.title,
        aiRewritten: draft.aiRewritten,
        errorCode: ghErr.code,
        errorMessage: ghErr.message,
      });
    }
  }

  return {
    repoFullName: repoLink.full_name,
    repoIsPrivate: repoLink.is_private,
    createdCount,
    deduplicatedCount,
    failedCount,
    results,
  };
}
