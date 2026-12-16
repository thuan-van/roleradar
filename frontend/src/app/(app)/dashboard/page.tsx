import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";

import { APPLICATION_STATUSES, STATUS_LABELS } from "@/lib/applications/status";
import { type ApplicationCard, listApplications } from "@/server/applications";
import { isReadOnly } from "@/lib/demo";
import { wakeBackend } from "@/server/backend-client";
import { requireUser } from "@/server/current-user";

import { StatusSelect } from "../status-select";

export const metadata: Metadata = { title: "Dashboard · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

function Card({ application }: { application: ApplicationCard }) {
  const { id, company, roleTitle, status, appliedDate } = application;
  return (
    <li className="rounded-lg border border-neutral-200 bg-white p-3 shadow-sm">
      <Link
        href={`/applications/${id}`}
        className="font-medium break-words text-neutral-900 hover:underline"
      >
        {roleTitle}
      </Link>
      <p className="text-sm break-words text-neutral-600">{company}</p>
      {appliedDate && <p className="mt-1 text-xs text-neutral-500">Applied {appliedDate}</p>}
      <div className="mt-3">
        <StatusSelect id={id} status={status} label={`Status of ${roleTitle} at ${company}`} />
      </div>
    </li>
  );
}

export default async function DashboardPage() {
  const user = await requireUser();
  const applications = await listApplications(user.id);
  // A head start, so FastAPI is awake by the time they score a job. The demo never needs it.
  if (!isReadOnly(user.id)) after(() => wakeBackend());

  return (
    <main className="mx-auto max-w-7xl px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Applications</h1>
          <p className="mt-1 text-sm text-neutral-600">
            Signed in as {user.email ?? user.name ?? "GitHub user"}
          </p>
        </div>
        <Link
          href="/applications/new"
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700"
        >
          Add application
        </Link>
      </div>

      {applications.length === 0 ? (
        <div className="mt-8 rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-16 text-center">
          <h2 className="font-semibold text-neutral-900">No applications yet</h2>
          <p className="mt-1 text-sm text-neutral-600">
            Add a role you&apos;re interested in, then move it along as you hear back.
          </p>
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
