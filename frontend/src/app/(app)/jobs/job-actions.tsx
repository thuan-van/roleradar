"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import type { ApplicationStatus } from "@/db/schema";
import { toLocalDate } from "@/lib/applications/local-date";
import { STATUS_LABELS } from "@/lib/applications/status";
import { isDemoUrl } from "@/lib/jobs/demo-posting";
import { saveJobAction } from "@/server/application-actions";
import { dismissJobAction, markAppliedAction } from "@/server/job-actions";
import { scoreJobAction } from "@/server/match-actions";

import { WakingNote } from "../waking-note";
import { useReadOnly } from "../read-only";
import { useDismissNotice } from "./dismiss-notice";

const BUTTON =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 hover:bg-neutral-100 disabled:opacity-60";

/**
 * Apply on the company's site, save to the pipeline, and score the active resume. `applyUrl` is null
 * once a posting has closed. Following it changes nothing, but then asks whether they applied.
 */
export function JobActions({
  jobId,
  title,
  applicationId,
  stage,
  applyUrl,
  hasScore,
  reportId,
  dismissed,
  canDismiss,
}: {
  jobId: string;
  title: string;
  applicationId: string | null;
  stage: ApplicationStatus | null;
  applyUrl: string | null;
  /** It has an up-to-date score, so a report explains it instead of working it out. */
  hasScore: boolean;
  reportId: string | null;
  dismissed: boolean;
  canDismiss: boolean;
}) {
  const readOnly = useReadOnly();
  const router = useRouter();
  const [saving, startSaving] = useTransition();
  const [scoring, startScoring] = useTransition();
  const [sorting, startSorting] = useTransition();
  /** They opened the company's site from here, so it's worth asking whether they applied. */
  const [visited, setVisited] = useState(false);
  const showNotice = useDismissNotice();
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

  function sort(action: () => Promise<{ error?: string }>, onDone?: () => void) {
    setError(undefined);
    startSorting(async () => {
      try {
        const result = await action();
        setError(result.error);
        if (!result.error) onDone?.();
      } catch {
        setError("The request didn't go through. Please try again.");
      }
    });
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
            onClick={() => setVisited(true)}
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
        {dismissed ? (
          <button
            type="button"
            onClick={() => sort(() => dismissJobAction(jobId, false))}
            disabled={sorting || readOnly}
            aria-label={`Show again: ${title}`}
            className={BUTTON}
          >
            Show again
          </button>
        ) : (
          canDismiss &&
          !applicationId && (
            <button
              type="button"
              onClick={() =>
                sort(
                  () => dismissJobAction(jobId, true),
                  () => showNotice({ id: jobId, title }),
                )
              }
              disabled={sorting || readOnly}
              aria-label={`Not interested: ${title}`}
              className="px-2 py-1.5 text-sm text-neutral-500 hover:text-neutral-900 disabled:opacity-60"
            >
              Not interested
            </button>
          )
        )}
      </div>
      {visited && (stage === null || stage === "saved") && (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm text-neutral-700">
          Did you apply?
          <button
            type="button"
            // The browser's date, as when moving an application.
            onClick={() => sort(() => markAppliedAction(jobId, toLocalDate()))}
            disabled={sorting}
            aria-label={`Mark as applied: ${title}`}
            className="font-medium text-neutral-900 underline disabled:opacity-60"
          >
            Mark as applied
          </button>
          <button
            type="button"
            onClick={() => setVisited(false)}
            aria-label={`Not yet: ${title}`}
            className="text-neutral-500 hover:text-neutral-900"
          >
            Not yet
          </button>
        </div>
      )}
      {scoring && <WakingNote />}
      {error && (
        <p role="alert" className="mt-2 max-w-60 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
