import type { JobScore } from "@/server/jobs";

/** How well a posting fits the active resume. Nothing if it hasn't been scored, or can't be. */
export function ScoreBadge({ score, fewSkills }: JobScore) {
  if (score === null) return null;
  const color = fewSkills
    ? "bg-neutral-100 text-neutral-700"
    : score >= 70
      ? "bg-emerald-100 text-emerald-900"
      : "bg-amber-100 text-amber-900";
  return (
    <span
      title={fewSkills ? "This posting names few skills, so the score says little." : undefined}
      className={`ml-2 inline-block rounded px-1.5 py-0.5 align-middle text-xs font-normal tracking-normal ${color}`}
    >
      Match {score}
      {fewSkills && " · limited info"}
    </span>
  );
}
