import type { Metadata } from "next";
import Link from "next/link";

import { listApplications } from "@/server/applications";
import { requireUser } from "@/server/current-user";
import { listMatchReports } from "@/server/match-reports";
import { listResumes } from "@/server/resumes";

import { MatchForm } from "./match-form";
import { ReportList } from "./report-list";

export const metadata: Metadata = { title: "Match · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

const CARD = "mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm";

export default async function MatchPage({
  searchParams,
}: {
  searchParams: Promise<{ application?: string | string[] }>;
}) {
  const user = await requireUser();
  const [{ application }, resumes, applications, reports] = await Promise.all([
    searchParams,
    listResumes(user.id),
    listApplications(user.id),
    listMatchReports(user.id),
  ]);
  const active = resumes.find((resume) => resume.isActive);
  // Compared with the user's own applications, so any other id in the URL is ignored.
  const selected = applications.find(({ id }) => id === application);

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Match</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Score your resume against a job description, and see why.
      </p>

      {active ? (
        <section className={CARD}>
          <p className="mb-4 text-sm break-words text-neutral-600">
            Using{" "}
            <Link href={`/resumes/${active.id}`} className="font-medium text-neutral-900 underline">
              {active.fileName}
            </Link>
            .{" "}
            <Link href="/resumes" className="underline hover:text-neutral-900">
              Change resume
            </Link>
          </p>
          <MatchForm
            applications={applications.map(({ id, roleTitle, company }) => ({
              id,
              label: `${roleTitle} · ${company}`,
            }))}
            selectedId={selected?.id}
          />
        </section>
      ) : (
        <p className="mt-6 rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center text-sm text-neutral-600">
          <Link href="/resumes" className="font-medium text-neutral-900 underline">
            Upload a resume first
          </Link>
        </p>
      )}

      {reports.length > 0 && (
        <section className={CARD}>
          <h2 className="mb-2 font-semibold text-neutral-900">Past reports</h2>
          <ReportList reports={reports} label="Past reports" />
        </section>
      )}
    </main>
  );
}
