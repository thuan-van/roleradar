import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import { APPLICATION_STATUSES, STATUS_LABELS } from "@/lib/applications/status";
import { isReadOnly } from "@/lib/demo";
import { daysSince, shortDate, timeAgo } from "@/lib/time-ago";
import { type ApplicationCard, listApplications } from "@/server/applications";
import { wakeBackend } from "@/server/backend-client";
import { requireUser } from "@/server/current-user";

import { StatusSelect } from "../status-select";
import { DeleteButton } from "./delete-button";

export const metadata: Metadata = { title: "Applications · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

/** Long enough that most companies would have answered, so it's time to follow up. */
const NO_REPLY_DAYS = 14;

/** Days without an answer, or null unless it's been long enough to follow up. */
function daysWithoutReply({ status, stageSince, appliedDate }: ApplicationCard): number | null {
  if (status !== "applied") return null;
  // An application added late counts from the day they applied.
  const applied = appliedDate ? new Date(`${appliedDate}T00:00:00Z`) : stageSince;
  const days = daysSince(applied < stageSince ? applied : stageSince);
  return days >= NO_REPLY_DAYS ? days : null;
}

function Card({ application }: { application: ApplicationCard }) {
  const { id, company, roleTitle, status, appliedDate, stageSince } = application;
  const silence = daysWithoutReply(application);
  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-3 shadow-sm">
      <Link
        href={`/applications/${id}`}
        className="font-medium break-words text-neutral-900 hover:underline"
      >
        {roleTitle}
      </Link>
      <p className="text-sm break-words text-neutral-600">{company}</p>
      <p className="mt-1 text-xs text-neutral-500">
        {status === "applied" && appliedDate ? (
          `Applied ${shortDate(appliedDate)}`
        ) : (
          <>
            {STATUS_LABELS[status]} {timeAgo(stageSince)}
            {appliedDate && ` · Applied ${shortDate(appliedDate)}`}
          </>
        )}
      </p>
      {silence !== null && (
        <p className="mt-2 w-fit rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">
          No reply in {silence} days
        </p>
      )}
      <div className="mt-3">
        <StatusSelect id={id} status={status} label={`Status of ${roleTitle} at ${company}`} />
      </div>
      {/* Only here: later stages have a history worth opening the application to delete. */}
      {status === "saved" && (
        <div className="mt-2">
          <DeleteButton
            id={id}
            text="Remove"
            label={`Remove ${roleTitle} at ${company}`}
            question={`Remove ${roleTitle} at ${company}? Any notes on it are deleted too.`}
          />
        </div>
      )}
    </li>
  );
}

const STEPS = [
  { href: "/resumes", title: "Upload your resume", text: "Postings are scored against it." },
  { href: "/jobs/boards", title: "Follow companies", text: "Their open roles appear under Jobs." },
  { href: "/jobs", title: "Save a job", text: "It shows up here, ready to track." },
];

export default async function ApplicationsPage() {
  const user = await requireUser();
  const applications = await listApplications(user.id);
  const overdue = applications.filter((item) => daysWithoutReply(item) !== null).length;
  // A head start, so FastAPI is awake by the time they score a job. The demo never needs it.
  if (!isReadOnly(user.id)) after(() => wakeBackend());

  return (
    <main className="mx-auto max-w-7xl px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Applications</h1>
          {applications.length > 0 && (
            <p className="mt-1 text-sm text-neutral-600">
              {applications.length} in total
              {overdue > 0 && ` · ${overdue} to follow up`}
            </p>
          )}
        </div>
        <Link
          href="/applications/new"
          className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark"
        >
          Add application
        </Link>
      </div>

      {applications.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-12">
          <h2 className="text-center font-semibold text-neutral-900">No applications yet</h2>
          <ol className="mx-auto mt-6 grid max-w-3xl gap-4 sm:grid-cols-3">
            {STEPS.map(({ href, title, text }, index) => (
              <li key={href} className="rounded-lg border border-neutral-200 p-4 text-sm">
                <Link href={href} className="font-medium text-neutral-900 hover:underline">
                  {index + 1}. {title}
                </Link>
                <p className="mt-1 text-neutral-600">{text}</p>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <div className="mt-8 flex gap-4 overflow-x-auto pb-4">
          {APPLICATION_STATUSES.map((status) => {
            const cards = applications.filter((application) => application.status === status);
            return (
              <section
                key={status}
                aria-labelledby={`column-${status}`}
                className="w-60 shrink-0 rounded-xl bg-neutral-100 p-3 xl:w-auto xl:min-w-0 xl:flex-1"
              >
                <h2
                  id={`column-${status}`}
                  className="flex justify-between px-1 text-sm font-semibold text-neutral-700"
                >
                  {STATUS_LABELS[status]} <span className="text-neutral-500">{cards.length}</span>
                </h2>
                <ul className="mt-3 space-y-3">
                  {cards.map((application) => (
                    <Card key={application.id} application={application} />
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </main>
  );
}
