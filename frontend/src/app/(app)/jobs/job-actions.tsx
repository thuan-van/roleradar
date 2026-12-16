"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { saveJobAction } from "@/server/application-actions";
import { scoreJobAction } from "@/server/match-actions";

import { WakingNote } from "../waking-note";

const BUTTON =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-sm text-neutral-900 hover:bg-neutral-100 disabled:opacity-60";

/** Save to the pipeline, and score the active resume. */
export function JobActions({
  jobId,
  title,
  applicationId,
}: {
  jobId: string;
  title: string;
  applicationId: string | null;
}) {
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
    <div className="shrink-0">
      <div className="flex items-center gap-2">
        {applicationId ? (
          <Link
            href={`/applications/${applicationId}`}
            aria-label={`View application: ${title}`}
            className="px-3 py-1.5 text-sm text-emerald-700 underline"
          >
            Saved
          </Link>
        ) : (
          <button
            type="button"
            onClick={save}
            disabled={saving}
            aria-label={`Save: ${title}`}
            className={BUTTON}
          >
            {saving ? "Saving…" : "Save"}
          </button>
        )}
        <button
          type="button"
          onClick={score}
          disabled={scoring}
          aria-label={`Score my resume: ${title}`}
          className={BUTTON}
        >
          {scoring ? "Scoring…" : "Score my resume"}
        </button>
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
