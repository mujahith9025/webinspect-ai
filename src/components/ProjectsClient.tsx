"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { LedgerToast } from "@/components/ledger/LedgerOverlays";
import {
  EmptyState,
  ErrorState,
  LedgerButton,
  NotMeasuredBadge,
} from "@/components/ledger/LedgerPrimitives";
import type { ProjectWithAudits } from "@/features/projects/schemas";
import type { MicrocopyNotice } from "@/lib/microcopy";

export function ProjectsClient({
  initialProjects,
  userEmail,
  claimedCount = 0,
}: {
  initialProjects: ProjectWithAudits[];
  userEmail: string;
  claimedCount?: number;
}) {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectWithAudits[]>(initialProjects);
  const [urlInput, setUrlInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<MicrocopyNotice | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(
    claimedCount > 0
      ? `Claimed ${claimedCount} guest audit${claimedCount === 1 ? "" : "s"} into your account.`
      : null
  );

  async function handleAddProject(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setSubmitting(true);

    try {
      const response = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: urlInput,
          name: nameInput.trim() || undefined,
        }),
      });
      const payload = await response.json();

      if (!response.ok) {
        setNotice({
          code: payload.error ?? "SAVE_FAILED",
          happened: payload.happened ?? "Could not add website.",
          nextAction: payload.nextAction ?? "Verify the URL syntax and try again.",
        });
        return;
      }

      setProjects((prev) => [payload.project as ProjectWithAudits, ...prev]);
      setUrlInput("");
      setNameInput("");
      setToastMessage(`Added ${payload.project.origin} to your ledger.`);
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRenameSave(projectId: string) {
    setBusyId(projectId);
    setNotice(null);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: renameValue }),
      });
      const payload = await response.json();

      if (!response.ok) {
        setNotice({
          code: "SAVE_FAILED",
          happened: payload.happened ?? "Could not rename project.",
          nextAction: payload.nextAction ?? "Check the name and retry.",
        });
        return;
      }

      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, name: payload.project.name } : p))
      );
      setRenamingId(null);
      setToastMessage(`Renamed project to "${payload.project.name}".`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleRunAudit(project: ProjectWithAudits) {
    setBusyId(project.id);
    setNotice(null);
    try {
      const response = await fetch("/api/audits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ projectId: project.id, url: project.origin }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setNotice({
          code: payload.error ?? "SAVE_FAILED",
          happened: payload.happened ?? "Could not start audit for website.",
          nextAction: payload.nextAction ?? "Verify target URL policy and try again.",
        });
        return;
      }
      router.push(`/audit/${payload.audit.id}`);
    } finally {
      setBusyId(null);
    }
  }

  async function handleDeleteProject(projectId: string) {
    setBusyId(projectId);
    setNotice(null);
    try {
      const response = await fetch(`/api/projects/${projectId}`, {
        method: "DELETE",
      });
      const payload = await response.json();

      if (!response.ok) {
        setNotice({
          code: "SAVE_FAILED",
          happened: payload.happened ?? "Could not delete project.",
          nextAction: payload.nextAction ?? "Refresh and try again.",
        });
        return;
      }

      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      setConfirmDeleteId(null);
      setToastMessage("Project and its cascaded audits deleted.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-8">
      <section
        aria-labelledby="add-project-heading"
        className="border bg-[var(--paper-elevated)] p-5 space-y-4"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-3">
          <div>
            <h2
              id="add-project-heading"
              className="text-base font-semibold text-[var(--ink)]"
            >
              Add a Website to Track
            </h2>
            <p className="text-xs text-[var(--ink-muted)] mt-0.5">
              Signed in as <span className="font-mono-ledger">{userEmail}</span> — rows
              are isolated by Supabase RLS.
            </p>
          </div>
          <span className="font-mono-ledger text-xs text-[var(--ink-muted)]">
            {projects.length} {projects.length === 1 ? "WEBSITE" : "WEBSITES"}
          </span>
        </div>

        <form
          onSubmit={handleAddProject}
          noValidate
          className="grid grid-cols-1 gap-3 md:grid-cols-12 items-end"
        >
          <div className="md:col-span-6">
            <label
              htmlFor="project-url-input"
              className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
            >
              Website URL (http / https)
            </label>
            <input
              id="project-url-input"
              type="url"
              value={urlInput}
              onChange={(e) => {
                setUrlInput(e.target.value);
                if (notice) setNotice(null);
              }}
              placeholder="https://example.com"
              className="w-full min-h-[44px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
            />
          </div>

          <div className="md:col-span-4">
            <label
              htmlFor="project-name-input"
              className="block font-mono-ledger text-xs uppercase tracking-wider text-[var(--ink-muted)] mb-1.5"
            >
              Label (Optional)
            </label>
            <input
              id="project-name-input"
              type="text"
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="Northwind Marketing"
              className="w-full min-h-[44px] rounded-[2px] border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-sm text-[var(--ink)]"
            />
          </div>

          <div className="md:col-span-2">
            <LedgerButton
              type="submit"
              variant="primary"
              disabled={submitting}
              className="w-full"
            >
              {submitting ? "Saving..." : "Add Website"}
            </LedgerButton>
          </div>
        </form>

        {notice && <ErrorState notice={notice} />}
      </section>

      {projects.length === 0 ? (
        <EmptyState
          title="No websites tracked yet — start with Step 1 above"
          description="Enter any public website URL (e.g., https://example.com) in 'Add a Website to Track' to register it under your account, attach audits, and store private reports."
          action={
            <Link
              href="/audit"
              className="ledger-btn border bg-[var(--paper)] px-3 py-2 font-mono-ledger text-xs uppercase tracking-wider hover:bg-[var(--paper-elevated)]"
            >
              Preview Audit Queue
            </Link>
          }
        />
      ) : (
        <section aria-labelledby="project-list-heading" className="space-y-4">
          <h2
            id="project-list-heading"
            className="font-mono-ledger text-xs uppercase tracking-widest text-[var(--ink-muted)]"
          >
            REGISTERED WEBSITES &amp; AUDITS
          </h2>

          <div className="space-y-4">
            {projects.map((proj) => {
              const isRenaming = renamingId === proj.id;
              const isConfirmingDelete = confirmDeleteId === proj.id;
              const isBusy = busyId === proj.id;

              return (
                <article
                  key={proj.id}
                  className="border bg-[var(--paper)] p-5 space-y-4 rounded-[2px]"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between border-b pb-4">
                    <div className="space-y-1 min-w-0">
                      {isRenaming ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor={`rename-${proj.id}`} className="sr-only">
                            Rename project
                          </label>
                          <input
                            id={`rename-${proj.id}`}
                            type="text"
                            value={renameValue}
                            onChange={(e) => setRenameValue(e.target.value)}
                            className="min-h-[38px] rounded-[2px] border border-[var(--ink)] bg-[var(--paper)] px-2.5 py-1 font-mono-ledger text-sm"
                          />
                          <LedgerButton
                            disabled={isBusy}
                            onClick={() => handleRenameSave(proj.id)}
                          >
                            Save Name
                          </LedgerButton>
                          <LedgerButton
                            variant="ghost"
                            onClick={() => setRenamingId(null)}
                          >
                            Cancel
                          </LedgerButton>
                        </div>
                      ) : (
                        <h3 className="text-lg font-semibold tracking-tight">
                          {proj.name}
                        </h3>
                      )}
                      <p className="font-mono-ledger text-xs text-[var(--ink-muted)] break-all">
                        {proj.origin}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <LedgerButton
                        variant="primary"
                        disabled={isBusy}
                        onClick={() => handleRunAudit(proj)}
                      >
                        {isBusy ? "Starting..." : "Run Crawl (50p)"}
                      </LedgerButton>
                      {!isRenaming && (
                        <LedgerButton
                          variant="secondary"
                          onClick={() => {
                            setRenamingId(proj.id);
                            setRenameValue(proj.name);
                          }}
                        >
                          Rename
                        </LedgerButton>
                      )}

                      {isConfirmingDelete ? (
                        <div className="flex items-center gap-2">
                          <LedgerButton
                            variant="primary"
                            disabled={isBusy}
                            onClick={() => handleDeleteProject(proj.id)}
                          >
                            Confirm Delete
                          </LedgerButton>
                          <LedgerButton
                            variant="secondary"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            Keep
                          </LedgerButton>
                        </div>
                      ) : (
                        <LedgerButton
                          variant="ghost"
                          onClick={() => setConfirmDeleteId(proj.id)}
                        >
                          Delete
                        </LedgerButton>
                      )}
                    </div>
                  </div>

                  {proj.audits.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--ink-muted)]">
                      <span>No audits recorded for this website yet.</span>
                      <Link
                        href={`/audit?target=${encodeURIComponent(proj.origin)}`}
                        className="font-mono-ledger uppercase underline underline-offset-4 hover:text-[var(--signal)]"
                      >
                        Open in Audit Queue
                      </Link>
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b font-mono-ledger uppercase tracking-wider text-[var(--ink-muted)]">
                            <th scope="col" className="py-2 pr-4 font-medium">
                              Audit ID
                            </th>
                            <th scope="col" className="py-2 pr-4 font-medium">
                              Status / Progress
                            </th>
                            <th scope="col" className="py-2 pr-4 font-medium">
                              Versions
                            </th>
                            <th scope="col" className="py-2 font-medium text-right">
                              Score
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {proj.audits.map((audit) => (
                            <tr key={audit.id}>
                              <td className="py-2.5 pr-4 font-mono-ledger">
                                <Link
                                  href={`/audit/${audit.id}`}
                                  className="underline underline-offset-4 hover:text-[var(--signal)]"
                                >
                                  {audit.id.slice(0, 8)}
                                  {audit.is_guest ? " (GUEST)" : ""}
                                </Link>
                              </td>
                              <td className="py-2.5 pr-4 font-mono-ledger uppercase">
                                {audit.status} · {audit.progress}% ({audit.max_pages}p
                                cap)
                              </td>
                              <td className="py-2.5 pr-4 font-mono-ledger text-[var(--ink-muted)]">
                                {audit.scoring_version} / {audit.lighthouse_version}
                              </td>
                              <td className="py-2.5 text-right font-mono-ledger">
                                {audit.overall_score !== null ? (
                                  <span className="font-semibold">
                                    {audit.overall_score}/100
                                  </span>
                                ) : (
                                  <NotMeasuredBadge />
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>
      )}

      <LedgerToast
        open={toastMessage !== null}
        message={toastMessage ?? ""}
        onDismiss={() => setToastMessage(null)}
      />
    </div>
  );
}
