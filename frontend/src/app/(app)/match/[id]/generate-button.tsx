"use client";

import { useState, useTransition } from "react";

import { generateSuggestionsAction, type GenerateResult } from "@/server/suggestion-actions";

import { LocalTime } from "../../local-time";

export function GenerateButton({ reportId, hasSaved }: { reportId: string; hasSaved: boolean }) {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<GenerateResult>({});

  function generate() {
    setResult({});
    startTransition(async () => {
      try {
        setResult(await generateSuggestionsAction(reportId));
      } catch {
        // The request itself failed, for example because the browser is offline.
        setResult({ error: "The request didn't go through. Please try again." });
      }
    });
  }

  return (
    <div className="mt-4">
      <button
        type="button"
        onClick={generate}
        disabled={pending}
        className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60"
      >
        {hasSaved ? "Generate again" : "Suggest better bullets"}
      </button>
      <p className="mt-2 text-xs text-neutral-500">
        This sends your resume text to Anthropic, without email addresses, phone numbers or links.
      </p>
      <div aria-live="polite">
        {pending && (
          <p className="mt-2 text-sm text-neutral-600">
            Writing suggestions… this can take a minute or two.
          </p>
        )}
        {result.error && !pending && (
          <p className="mt-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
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
