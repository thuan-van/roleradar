"use client";

import { useReadOnly } from "../read-only";
import { useScoring } from "../scoring";

/** Scores every posting that needs it now, instead of waiting for the next scheduled run. */
export function ScorePostings() {
  const { running, start } = useScoring();
  // Everything in the demo is scored already.
  if (useReadOnly()) return null;
  return (
    <button
      type="button"
      onClick={() => start("all")}
      disabled={running}
      title="Scores your active resume against every open posting. Early-career engineering roles are scored by themselves after a sync."
      className="rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 hover:bg-neutral-100 disabled:opacity-60"
    >
      {running ? "Scoring postings…" : "Score new and outdated postings"}
    </button>
  );
}
