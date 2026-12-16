import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { breakdownSchema, describeRequirement, scoreVerdict } from "@/lib/matching/report";
import { requireUser } from "@/server/current-user";
import { getMatchReport } from "@/server/match-reports";

import { LocalTime } from "../../local-time";
import { Breakdown } from "./breakdown";
import { DeleteReportButton } from "./delete-report-button";
import { Suggestions } from "./suggestions";

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

export const metadata: Metadata = { title: "Match report · RoleRadar" };

const NOTE = "mt-6 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900";

export default async function MatchReportPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  // The same 404 for a malformed id, a missing report and someone else's.
  const details = id.success ? await getMatchReport(user.id, id.data) : null;
  if (!details) notFound();
  const { report, resumeName, application } = details;
  // Checked, because an old report may predate the current format.
  const breakdown = breakdownSchema.safeParse(report.breakdown);
  const verdict = scoreVerdict(report.score);
  const missing = breakdown.success
    ? breakdown.data.missing_skills.map(describeRequirement).join(", ")
    : "";

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <Link href="/match" className="text-sm text-neutral-600 hover:text-neutral-900">
        ← All reports
      </Link>
      <div className="mt-2 flex items-start justify-between gap-6">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words text-neutral-900">
            {report.jobTitle ?? "Untitled job"}
          </h1>
          <p className="mt-1 text-sm break-words text-neutral-500">
            <Link href={`/resumes/${report.resumeId}`} className="underline hover:text-neutral-900">
              {resumeName}
            </Link>{" "}
            · <LocalTime iso={report.createdAt.toISOString()} />
          </p>
          {application && (
            <p className="mt-1 text-sm break-words text-neutral-500">
              Application:{" "}
              <Link
                href={`/applications/${application.id}`}
                className="underline hover:text-neutral-900"
              >
                {application.roleTitle} at {application.company}
              </Link>
            </p>
          )}
        </div>
        <p aria-label="Match score" className="shrink-0 text-neutral-500">
          <span className={`text-5xl font-semibold ${verdict.color}`}>{report.score}</span>/100
        </p>
      </div>

      <p className="mt-4 text-neutral-800">
        <span className={`font-medium ${verdict.color}`}>{verdict.label}.</span>{" "}
        {missing && `Missing from your resume: ${missing}.`}
      </p>

      {breakdown.success ? (
        <>
          {breakdown.data.few_skills && (
            <p className={NOTE}>
              Based on few skills: this description names only one or two, so treat the score as
              rough.
            </p>
          )}
          <Breakdown breakdown={breakdown.data} />
          <Suggestions userId={user.id} reportId={report.id} breakdown={breakdown.data} />
        </>
      ) : (
        <p className={NOTE}>This report&apos;s breakdown can&apos;t be shown. Score it again.</p>
      )}

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <details>
          <summary className="cursor-pointer font-semibold text-neutral-900">Job description</summary>
          <pre className="mt-4 font-sans text-sm break-words whitespace-pre-wrap text-neutral-800">
            {report.jobDescription}
          </pre>
        </details>
      </section>

      <div className="mt-6">
        <DeleteReportButton id={report.id} />
      </div>
    </main>
  );
}
