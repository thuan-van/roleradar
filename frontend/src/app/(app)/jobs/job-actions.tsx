"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ApplicationStatus } from "@/db/schema";
import { STATUS_LABELS } from "@/lib/applications/status";
import { isDemoUrl } from "@/lib/jobs/demo-posting";
import { saveJobAction } from "@/server/application-actions";
import { scoreJobAction } from "@/server/match-actions";

import { WakingNote } from "../waking-note";
import { useReadOnly } from "../read-only";

const BUTTON =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 hover:bg-neutral-100 disabled:opacity-60";

/**
 * Apply on the company's site, save to the pipeline, and score the active resume. `applyUrl` is null
 * once a posting has closed. Following it doesn't change the pipeline.
 */
export function JobActions({
  jobId,
  title,
  applicationId,
  stage,
  applyUrl,
  hasScore,
  reportId,
}: {
  jobId: string;
  title: string;
  applicationId: string | null;
  stage: ApplicationStatus | null;
  applyUrl: string | null;
  /** It has an up-to-date score, so a report explains it instead of working it out. */
  hasScore: boolean;
  reportId: string | null;
}) {
  const readOnly = useReadOnly();
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [scoring, startScoring] = useTransition();
  const [error, setError] = useState<string>();

  async function attempt(action: () => Promise<{ id: string } | { error: string }>) {
    setError(undefined);
    try {
      const result = await action();
      if ("id" in result) return result.id;
      setError(result.error);
    } catch {
      // The request itself failed, for example because the browser is offline.
      setError("The request didn't go through. Please try again.");
    }
  }

  function save() {
    // The action refreshes the page, which then shows the link to the application.
    startSaving(async () => void (await attempt(() => saveJobAction(jobId))));
  }

  function score() {
    startScoring(async () => {
      const id = await attempt(() => scoreJobAction(jobId));
      if (id) startScoring(() => router.push(`/match/${id}`));
    });
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        {applyUrl && isDemoUrl(applyUrl) && (
          <span className="rounded-lg border border-dashed border-neutral-300 px-3 py-1.5 text-sm text-neutral-500">
            Demo posting
          </span>
        )}
        {applyUrl && !isDemoUrl(applyUrl) && (
          <a
            href={applyUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Apply on Company Site: ${title} (opens in a new tab)`}
            className="rounded-lg bg-neutral-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-neutral-700"
          >
            Apply <span aria-hidden>↗</span>
          </a>
        )}
        {applicationId ? (
          <Link
            href={`/applications/${applicationId}`}
            aria-label={`View application (${STATUS_LABELS[stage ?? "saved"]}): ${title}`}
            className={`px-3 py-1.5 text-sm underline ${stage === "rejected" ? "text-neutral-500" : "text-emerald-700"}`}
          >
            {STATUS_LABELS[stage ?? "saved"]}
          </Link>
        ) : (
          <button
            type="button"
            onClick={save}
            disabled={saving || readOnly}
            aria-label={`Save: ${title}`}
            className={BUTTON}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        {reportId ? (
          <Link href={`/match/${reportId}`} aria-label={`Why this score: ${title}`} className={BUTTON}>
            Why this score?
          </Link>
        ) : (
          <button
            type="button"
            onClick={score}
            disabled={scoring || readOnly}
            aria-label={`${hasScore ? "Why this score" : "Score my resume"}: ${title}`}
            className={BUTTON}
          >
            {scoring ? "Scoring…" : hasScore ? "Why this score?" : "Score my resume"}
          </button>
        )}
      </div>
      {scoring && <WakingNote />}
      {error && (
        <p role="alert" className="mt-2 max-w-60 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
