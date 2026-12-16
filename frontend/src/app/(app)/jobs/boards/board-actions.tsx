"use client";

import { useState, useTransition } from "react";

import {
  type BoardActionResult,
  pauseBoardAction,
  removeBoardAction,
  syncBoardAction,
} from "@/server/board-actions";

import { LocalTime } from "../../local-time";
import { useScoring } from "../../scoring";
import { WakingNote } from "../../waking-note";
import { useReadOnly } from "../../read-only";

const BUTTON = "text-sm text-neutral-600 underline hover:text-neutral-900 disabled:opacity-50";

export function BoardActions({
  id,
  company,
  isPaused,
}: {
  id: string;
  company: string;
  isPaused: boolean;
}) {
  const { start } = useScoring();
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<BoardActionResult>({});

  function run(action: () => Promise<BoardActionResult>) {
    setResult({});
    startTransition(async () => {
      try {
        const done = await action();
        setResult(done);
        if (done.status === "synced") start("early");
      } catch {
        // The request itself failed, for example because the browser is offline.
        setResult({ error: "The request didn't go through. Please try again." });
      }
    });
  }

  function remove() {
    const question = `Stop following ${company}? Jobs you saved to your applications are kept.`;
    if (window.confirm(question)) run(() => removeBoardAction(id));
  }

  return (
    <div className="max-w-72">
      <div className="flex gap-4">
        <button
          type="button"
          onClick={() => run(() => syncBoardAction(id))}
          disabled={pending || isPaused || readOnly}
          aria-label={`Sync ${company}`}
          className={BUTTON}
        >
          Sync
        </button>
        <button
          type="button"
          onClick={() => run(() => pauseBoardAction(id, !isPaused))}
          disabled={pending || readOnly}
          aria-label={`${isPaused ? "Resume" : "Pause"} ${company}`}
          className={BUTTON}
        >
          {isPaused ? "Resume" : "Pause"}
        </button>
        <button
          type="button"
          onClick={remove}
          disabled={pending || readOnly}
          aria-label={`Remove ${company}`}
          className={BUTTON}
        >
          Remove
        </button>
      </div>
      {pending && <WakingNote />}
      <div aria-live="polite" className="mt-1 text-sm">
        {pending && <p className="text-neutral-600">Working…</p>}
        {!pending && result.message && <p className="text-emerald-700">{result.message}</p>}
        {!pending && result.error && (
          <p className="text-red-700">
            {result.error}
            {result.retryAt && (
              <>
                {" "}
                Try again after <LocalTime iso={result.retryAt} />.
              </>
            )}
          </p>
        )}
      </div>
    </div>
  );
}
