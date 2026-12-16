"use client";

import { useState, useTransition } from "react";

import { scoreFeedAction } from "@/server/match-actions";

import { WakingNote } from "../waking-note";

/** Scores postings now, instead of waiting for the next scheduled run. */
export function ScorePostings() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ message?: string; error?: string }>({});

  function score() {
    setResult({});
    startTransition(async () => {
      try {
        setResult(await scoreFeedAction());
      } catch {
        // The request itself failed, for example because the browser is offline.
        setResult({ error: "The request didn't go through. Please try again." });
      }
    });
  }

  return (
    <div className="mt-6 flex flex-wrap items-center gap-4 text-sm">
      <button
        type="button"
        onClick={score}
        disabled={pending}
        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-neutral-900 hover:bg-neutral-100 disabled:opacity-60"
      >
        {pending ? "Scoring postings…" : "Score new and outdated postings"}
      </button>
      <p aria-live="polite" className={result.error ? "text-red-700" : "text-neutral-600"}>
        {result.error ?? result.message ?? "Scores your active resume against open postings."}
      </p>
      {pending && <WakingNote />}
    </div>
  );
}
