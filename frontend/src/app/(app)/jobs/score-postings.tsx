"use client";

import { useScoring } from "../scoring";
import { useReadOnly } from "../read-only";

/** Scores every posting that needs it now, instead of waiting for the next scheduled run. */
export function ScorePostings() {
  const readOnly = useReadOnly();
  const { running, start } = useScoring();
  return (
    <div className="mt-6 flex flex-wrap items-center gap-4 text-sm">
      <button
        type="button"
        onClick={() => start("all")}
        disabled={running || readOnly}
        className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-neutral-900 hover:bg-neutral-100 disabled:opacity-60"
      >
        {running ? "Scoring postings…" : "Score new and outdated postings"}
      </button>
      <p className="text-neutral-600">
        Scores your active resume against every open posting. Early-career engineering roles are
        scored by themselves after a sync.
      </p>
    </div>
  );
}
