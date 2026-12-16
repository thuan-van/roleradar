import { Suspense } from "react";

import { isReadOnly } from "@/lib/demo";
import type { MatchBreakdown } from "@/lib/matching/report";
import {
  OFF,
  suggestionContext,
  suggestionListSchema,
  UNAVAILABLE,
} from "@/lib/suggestions/suggestions";
import { getSuggestions } from "@/server/bullet-suggestions";
import { suggestionsEnabled } from "@/server/suggestions-status";

import { CopyButton } from "./copy-button";
import { GenerateButton } from "./generate-button";

/** Depends on FastAPI, so it loads on its own and never delays the rest of the page. */
async function Controls({ reportId, hasSaved }: { reportId: string; hasSaved: boolean }) {
  const enabled = await suggestionsEnabled();
  if (enabled) return <GenerateButton reportId={reportId} hasSaved={hasSaved} />;
  // Saying they aren't available, right under some, would be confusing.
  if (hasSaved) return null;
  return (
    <p className="mt-4 text-sm text-neutral-500">{enabled === false ? OFF : UNAVAILABLE}</p>
  );
}

export async function Suggestions({
  userId,
  reportId,
  breakdown,
}: {
  userId: string;
  reportId: string;
  breakdown: MatchBreakdown;
}) {
  const saved = suggestionListSchema.safeParse(
    (await getSuggestions(userId, reportId))?.suggestions ?? [],
  );
  const suggestions = saved.success ? saved.data : [];
  const missing = suggestionContext(breakdown).missing_skills;

  return (
    <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
      <h2 className="font-semibold text-neutral-900">Resume suggestions</h2>
      <p className="mt-1 text-sm text-neutral-500">
        Clearer wording for bullets already in your resume, aimed at this job. Your resume and
        score don&apos;t change.
      </p>

      {suggestions.length > 0 && (
        <>
          <ul aria-label="Resume suggestions" className="mt-4 space-y-4">
            {suggestions.map(({ source, suggestion, skills }) => (
              <li key={source} className="rounded-lg border border-neutral-200 p-4 text-sm">
                <p className="text-xs font-medium text-neutral-500">Original</p>
                <p className="mt-1 break-words text-neutral-600">{source}</p>
                <div className="mt-3 flex items-baseline justify-between gap-4">
                  <p className="text-xs font-medium text-neutral-500">Suggestion</p>
                  <CopyButton text={suggestion} label={`Copy suggestion: ${suggestion}`} />
                </div>
                <p className="mt-1 break-words text-neutral-900">{suggestion}</p>
                {skills.length > 0 && (
                  <p className="mt-2 text-xs text-neutral-500">Shows: {skills.join(", ")}</p>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Written by AI. Check that every detail is true before using it.
          </p>
          {missing.length > 0 && (
            <p className="mt-3 text-sm break-words text-neutral-600">
              Not found in your resume: {missing.join(", ")}. Add them only if you&apos;ve really
              used them.
            </p>
          )}
        </>
      )}

      {isReadOnly(userId) ? (
        suggestions.length === 0 && (
          <p className="mt-4 text-sm text-neutral-500">
            The demo has suggestions for one report: Software Engineer, New Grad.
          </p>
        )
      ) : (
        <Suspense fallback={<p className="mt-4 text-sm text-neutral-500">Loading…</p>}>
          <Controls reportId={reportId} hasSaved={suggestions.length > 0} />
        </Suspense>
      )}
    </section>
  );
}
