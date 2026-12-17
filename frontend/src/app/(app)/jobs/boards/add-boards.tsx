"use client";

import { type FormEvent, useState, useTransition } from "react";

import { type BoardRef, SOURCE_LABELS } from "@/lib/boards/input";
import {
  addBoardAction,
  type BoardActionResult,
  followPresetsAction,
} from "@/server/board-actions";

import { useScoring } from "../../scoring";
import { WakingNote } from "../../waking-note";
import { useReadOnly } from "../../read-only";

type Preset = BoardRef & { company: string; isFollowed: boolean };

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-accent";
const LABEL = "block text-sm font-medium text-neutral-700";

/** One at a time: every button waits for the board being added. */
export function AddBoards({ presets }: { presets: Preset[] }) {
  const { start } = useScoring();
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  /** A typed board may have to be fetched, which is slow. Popular ones never are. */
  const [isTyped, setIsTyped] = useState(false);
  const [result, setResult] = useState<BoardActionResult>({});

  function run(action: () => Promise<BoardActionResult>, onAdded?: () => void) {
    setResult({});
    setIsTyped(onAdded !== undefined);
    startTransition(async () => {
      try {
        const added = await action();
        setResult(added);
        if (added.error) return;
        onAdded?.();
        // Otherwise there's nothing to score, and no reason to wake FastAPI.
        if (added.hasPostings) start("early");
      } catch {
        // The request itself failed, for example because the browser is offline.
        setResult({ error: "The request didn't go through. Please try again." });
      }
    });
  }

  // Not <form action>: React resets the form after an action, losing a mistyped name.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const board = String(data.get("board") ?? "");
    const source = String(data.get("source") ?? "");
    run(() => addBoardAction({ board, source }), () => form.reset());
  }

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold text-neutral-900">Popular companies</h2>
        {presets.some(({ isFollowed }) => !isFollowed) && (
          <button
            type="button"
            onClick={() => run(followPresetsAction)}
            disabled={pending || readOnly}
            className="rounded-lg bg-accent px-3 py-1.5 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-60"
          >
            Follow all starter companies
          </button>
        )}
      </div>
      <ul aria-label="Popular companies" className="mt-3 flex flex-wrap gap-2">
        {presets.map(({ company, source, token, isFollowed }) => (
          <li key={`${source}/${token}`}>
            <button
              type="button"
              onClick={() => run(() => addBoardAction({ board: token, source }))}
              disabled={pending || isFollowed || readOnly}
              aria-label={isFollowed ? `${company}, following` : `Follow ${company}`}
              className="rounded-full border border-neutral-300 bg-white px-3 py-1 text-sm text-neutral-900 hover:bg-neutral-100 disabled:opacity-50"
            >
              {isFollowed ? "✓" : "+"} {company}
            </button>
          </li>
        ))}
      </ul>

      <form onSubmit={submit} className="mt-6 space-y-4">
        <h2 className="font-semibold text-neutral-900">Add another</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className={`${LABEL} sm:col-span-2`}>
            Greenhouse or Lever board URL or slug
            <input
              name="board"
              required
              maxLength={500}
              autoCapitalize="none"
              spellCheck={false}
              placeholder="https://jobs.lever.co/company"
              aria-describedby="board-help"
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Provider (only for a slug)
            <select name="source" className={INPUT}>
              {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div id="board-help" className="space-y-1 text-sm break-words text-neutral-600">
          <p>
            Works: <code>https://boards.greenhouse.io/stripe</code>,{" "}
            <code>https://jobs.lever.co/palantir</code>, or just the slug, <code>stripe</code>.
          </p>
          <p>
            Doesn&apos;t work: a company&apos;s own careers page, or Workday, Ashby and LinkedIn
            links. If the company uses Greenhouse or Lever, its job links usually lead to one of the
            addresses above.
          </p>
        </div>
        <button
          type="submit"
          disabled={pending || readOnly}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark disabled:opacity-60"
        >
          Follow
        </button>
      </form>

      {pending && isTyped && <WakingNote />}
      <div aria-live="polite" className="text-sm">
        {pending && isTyped && (
          <p className="mt-4 text-neutral-600">Fetching postings… this can take a few seconds.</p>
        )}
        {!pending && result.message && <p className="mt-4 text-emerald-700">{result.message}</p>}
        {!pending && result.error && (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-red-700">{result.error}</p>
        )}
      </div>
    </>
  );
}
