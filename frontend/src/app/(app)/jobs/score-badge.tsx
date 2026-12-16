import type { JobSeniority } from "@/db/schema";
import { SENIORITY_LABELS } from "@/lib/jobs/filters";
import type { JobScore } from "@/server/jobs";

const BADGE =
  "ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-xs font-normal tracking-normal";

/** How well a posting fits the active resume. Nothing if it hasn't been scored, or can't be. */
export function ScoreBadge({ score, fewSkills, outdated, scoringVersion }: JobScore) {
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
    : score >= 70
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
