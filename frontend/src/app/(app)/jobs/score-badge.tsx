import type { JobSeniority } from "@/db/schema";
import { SENIORITY_LABELS } from "@/lib/jobs/filters";
import { STRONG_SCORE } from "@/lib/matching/report";
import type { JobScore } from "@/server/jobs";

const BADGE =
  "ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-xs font-normal tracking-normal";

/** How well a posting fits the active resume. Nothing if it hasn't been scored, or can't be. */
export function ScoreBadge({
  score,
  fewSkills,
  outdated,
  scoringVersion,
}: Pick<JobScore, "score" | "fewSkills" | "outdated" | "scoringVersion">) {
  if (score === null) return null;
  if (outdated) {
    const reason =
      outdated === "rules"
        ? `This score comes from older rules (v${scoringVersion}).`
        : "This posting changed after it was scored.";
    return (
      <span
        title={`${reason} Use "Score new and outdated postings" on the Jobs page to update it.`}
        className={`${BADGE} border border-dashed border-neutral-400 bg-white text-neutral-600`}
      >
        Match {score} · outdated, rescore
      </span>
    );
  }
  const color = fewSkills
    ? "bg-neutral-100 text-neutral-700"
    : score >= STRONG_SCORE
      ? "bg-emerald-100 text-emerald-900"
      : "bg-amber-100 text-amber-900";
  return (
    <span
      title={fewSkills ? "This posting names few skills, so the score says little." : undefined}
      className={`${BADGE} ${color}`}
    >
      Match {score}
      {fewSkills && " · limited info"}
    </span>
  );
}

const SHOWN_SKILLS = 3;

/** What holds the score back. Nothing for an outdated score, whose list may be wrong too. */
export function MissingSkills({
  score,
  missingSkills,
  outdated,
}: Pick<JobScore, "score" | "missingSkills" | "outdated">) {
  if (score === null || outdated || !missingSkills?.length) return null;
  const more = missingSkills.length - SHOWN_SKILLS;
  return (
    <p className="mt-1 text-sm break-words text-amber-800">
      Missing: {missingSkills.slice(0, SHOWN_SKILLS).join(", ")}
      {more > 0 && ` and ${more} more`}
    </p>
  );
}

/** The level a posting is for. Nothing if it hasn't been worked out yet. */
export function LevelBadge({ seniority }: { seniority: JobSeniority | null }) {
  if (!seniority) return null;
  return (
    <span className={`${BADGE} bg-neutral-100 text-neutral-700`}>
      {SENIORITY_LABELS[seniority]}
    </span>
  );
}

/** Only for a posting known to be in another language. */
export function LanguageBadge({ isEnglish }: { isEnglish: boolean | null }) {
  if (isEnglish !== false) return null;
  return <span className={`${BADGE} bg-sky-100 text-sky-900`}>Not in English</span>;
}
