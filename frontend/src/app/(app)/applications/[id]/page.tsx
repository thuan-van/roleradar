import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { STATUS_LABELS } from "@/lib/applications/status";
import { applicationIdSchema } from "@/lib/applications/validation";
import { isDemoUrl } from "@/lib/jobs/demo-posting";
import { getApplication } from "@/server/applications";
import { requireUser } from "@/server/current-user";
import { listMatchReports } from "@/server/match-reports";

import { LocalTime } from "../../local-time";
import { ReportList } from "../../match/report-list";
import { StatusSelect } from "../../status-select";
import { ApplicationForm } from "../application-form";
import { DeleteButton } from "../delete-button";

export const metadata: Metadata = { title: "Application · RoleRadar" };

export default async function ApplicationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = applicationIdSchema.safeParse((await params).id);
  // The same 404 for a malformed id, a missing application and someone else's.
  const application = id.success ? await getApplication(user.id, id.data) : null;
  if (!application) notFound();
  const reports = await listMatchReports(user.id, application.id);

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight break-words text-neutral-900">
            {application.roleTitle}
          </h1>
          <p className="break-words text-neutral-600">{application.company}</p>
          {application.jobUrl && !isDemoUrl(application.jobUrl) && (
            <a
              href={application.jobUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-sm text-neutral-600 underline hover:text-neutral-900"
            >
              View job posting
            </a>
          )}
        </div>
        <div className="w-40">
          <StatusSelect id={application.id} status={application.status} label="Status" />
        </div>
      </div>

      <section className="mt-8 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 font-semibold text-neutral-900">Details</h2>
        <ApplicationForm
          application={{
            id: application.id,
            values: {
              company: application.company,
              roleTitle: application.roleTitle,
              jobUrl: application.jobUrl ?? "",
              appliedDate: application.appliedDate ?? "",
              notes: application.notes ?? "",
            },
          }}
        />
      </section>

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="font-semibold text-neutral-900">Match reports</h2>
          <Link
            href={`/match?application=${application.id}`}
            className="text-sm text-neutral-600 underline hover:text-neutral-900"
          >
            Score my resume
          </Link>
        </div>
        {reports.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">None yet</p>
        ) : (
          <ReportList reports={reports} label="Match reports" />
        )}
      </section>

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="mb-4 font-semibold text-neutral-900">History</h2>
        <ol aria-label="Status history" className="space-y-2 text-sm">
          {application.events.map((event) => (
            <li key={event.id} className="flex flex-wrap justify-between gap-x-4">
              <span className="text-neutral-900">
                {event.fromStatus
                  ? `${STATUS_LABELS[event.fromStatus]} → ${STATUS_LABELS[event.toStatus]}`
                  : `Added as ${STATUS_LABELS[event.toStatus]}`}
              </span>
              <span className="text-neutral-500">
                <LocalTime iso={event.createdAt.toISOString()} />
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-6">
        <DeleteButton
          id={application.id}
          text="Delete application"
          question="Delete this application and its history? This can't be undone."
        />
      </div>
    </main>
  );
}
