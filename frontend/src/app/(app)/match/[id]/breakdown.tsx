import {
  ADJUSTMENT_LABELS,
  describeRequirement,
  type MatchBreakdown,
  type Requirement,
  ROLE_LABELS,
} from "@/lib/matching/report";

const CARD = "mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm";
const format = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

function Part({
  name,
  part,
  notJudged,
}: {
  name: string;
  part: MatchBreakdown["skills"];
  notJudged: string;
}) {
  const judged = part.weight > 0;
  return (
    <li>
      <div className="flex justify-between gap-4 text-sm">
        <span className="font-medium text-neutral-900">{name}</span>
        <span className="text-right text-neutral-600">
          {judged
            ? `${format.format(part.points)} of ${format.format(part.weight)} points`
            : notJudged}
        </span>
      </div>
      {judged && (
        <div aria-hidden className="mt-1 h-2 rounded-full bg-neutral-100">
          <div
            className="h-2 rounded-full bg-accent"
            style={{ width: `${(100 * part.points) / part.weight}%` }}
          />
        </div>
      )}
    </li>
  );
}

/** Nothing if there are none, so an empty group takes no room. */
function Chips({ label, items, tone }: { label: string; items: string[]; tone: string }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4">
      <h3 className="text-sm font-medium text-neutral-700">
        {label} ({items.length})
      </h3>
      <ul aria-label={label} className="mt-2 flex flex-wrap gap-2">
        {items.map((item) => (
          <li key={item} className={`rounded-full px-2.5 py-0.5 text-sm ring-1 ${tone}`}>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}

const MATCHED = "bg-emerald-50 text-emerald-800 ring-emerald-200";
const MISSING = "bg-amber-50 text-amber-900 ring-amber-200";

const labels = (requirements: Requirement[], preferred: boolean) =>
  requirements.filter((item) => item.preferred === preferred).map(describeRequirement);

export function Breakdown({ breakdown }: { breakdown: MatchBreakdown }) {
  const { skills, keywords, role, matched_skills, missing_skills, job_roles, adjustments } =
    breakdown;
  const hasPreferred = [...matched_skills, ...missing_skills].some((item) => item.preferred);
  const shared = keywords.weight === 0 || role.weight === 0;

  return (
    <>
      <section className={CARD}>
        <h2 className="mb-4 font-semibold text-neutral-900">How it adds up</h2>
        <ul className="space-y-4">
          <Part name="Skills" part={skills} notJudged="Not judged" />
          <Part name="Keywords" part={keywords} notJudged="Not judged: too few recurring terms" />
          {/* Many titles, such as "Software Engineer", don't name a kind of role. */}
          {role.weight > 0 && (
            <Part
              name={
                job_roles.length > 0
                  ? `Role: ${job_roles.map((item) => ROLE_LABELS[item]).join(", ")}`
                  : "Role"
              }
              part={role}
              notJudged="Not judged"
            />
          )}
          {adjustments.map(({ reason, points }) => (
            <li key={reason} className="flex justify-between gap-4 text-sm">
              <span className="font-medium text-neutral-900">{ADJUSTMENT_LABELS[reason]}</span>
              <span className="text-right text-red-700">
                −{format.format(Math.abs(points))} points
              </span>
            </li>
          ))}
        </ul>
        {shared && (
          <p className="mt-4 text-xs text-neutral-500">
            {role.weight === 0
              ? "This job doesn't name a kind of role, such as backend, so those points went to the other parts."
              : "Points from a part that can't be judged are shared among the others."}
          </p>
        )}
      </section>

      <section className={CARD}>
        <h2 className="font-semibold text-neutral-900">Skills</h2>
        <Chips label="Matched skills" items={labels(matched_skills, false)} tone={MATCHED} />
        <Chips label="Missing skills" items={labels(missing_skills, false)} tone={MISSING} />
        {hasPreferred && (
          <>
            <p className="mt-6 border-t border-neutral-200 pt-4 text-sm text-neutral-500">
              Nice to have. These count half.
            </p>
            <Chips
              label="Matched preferred skills"
              items={labels(matched_skills, true)}
              tone={MATCHED}
            />
            <Chips
              label="Missing preferred skills"
              items={labels(missing_skills, true)}
              tone={MISSING}
            />
          </>
        )}
      </section>

      {keywords.weight > 0 && (
        <section className={CARD}>
          <h2 className="font-semibold text-neutral-900">Keywords</h2>
          <p className="mt-1 text-sm text-neutral-500">
            Other words this description uses more than once.
          </p>
          <Chips label="Matched keywords" items={breakdown.matched_keywords} tone={MATCHED} />
          <Chips label="Missing keywords" items={breakdown.missing_keywords} tone={MISSING} />
        </section>
      )}
    </>
  );
}
