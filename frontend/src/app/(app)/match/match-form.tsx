"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState, useTransition } from "react";

import { MAX_TITLE_LENGTH, parseJob } from "@/lib/matching/input";
import { scoreMatchAction } from "@/server/match-actions";

import { WakingNote } from "../waking-note";
import { useReadOnly } from "../read-only";

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-neutral-900";
const LABEL = "block text-sm font-medium text-neutral-700";

export function MatchForm({
  applications,
  selectedId,
}: {
  applications: { id: string; label: string }[];
  selectedId?: string;
}) {
  const router = useRouter();
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  // Not <form action>: React resets the form after an action, losing the pasted text.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    // Checked here for a fast answer, and again on the server.
    const job = parseJob(formData.get("jobDescription"), formData.get("jobTitle"));
    if ("error" in job) {
      setError(job.error);
      return;
    }
    setError(undefined);
    startTransition(async () => {
      try {
        const result = await scoreMatchAction(formData);
        if ("error" in result) setError(result.error);
        else startTransition(() => router.push(`/match/${result.id}`));
      } catch {
        // The request itself failed: offline, or refused before reaching the action.
        setError("The request didn't go through. Please try again.");
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label className={LABEL}>
        Job description
        <textarea
          name="jobDescription"
          rows={10}
          placeholder="Paste the full posting"
          className={INPUT}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className={LABEL}>
          Job title (optional)
          <input name="jobTitle" maxLength={MAX_TITLE_LENGTH} className={INPUT} />
        </label>
        {applications.length > 0 && (
          <label className={LABEL}>
            Link to application (optional)
            <select name="applicationId" defaultValue={selectedId ?? ""} className={INPUT}>
              <option value="">None</option>
              {applications.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <button
        type="submit"
        disabled={pending || readOnly}
        className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60"
      >
        {pending ? "Scoring…" : "Score my resume"}
      </button>
      {pending && <WakingNote />}
      {error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </form>
  );
}
