import type { Metadata } from "next";
import Link from "next/link";

import { SOURCE_LABELS } from "@/lib/boards/input";
import { jobsUrl, PAGE_SIZE, parseFilters } from "@/lib/jobs/filters";
import { listTrackedBoards } from "@/server/boards";
import { requireUser } from "@/server/current-user";
import { type JobSummary, listJobs } from "@/server/jobs";
import { countResumes } from "@/server/resumes";

import { LocalTime } from "../local-time";
import { JobActions } from "./job-actions";
import { ScoreBadge } from "./score-badge";
import { ScorePostings } from "./score-postings";

export const metadata: Metadata = { title: "Jobs · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-neutral-900";
const LABEL = "block text-sm font-medium text-neutral-700";
const EMPTY =
  "mt-6 rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center text-sm text-neutral-600";

function JobRow({ job }: { job: JobSummary }) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-4 py-4">
      <div className="min-w-0 flex-1 basis-72">
        <Link
          href={`/jobs/${job.id}`}
          className="font-medium break-words text-neutral-900 hover:underline"
        >
          {job.title}
        </Link>
        {job.closedAt && (
          <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-xs text-neutral-700">
            Closed
          </span>
        )}
        <ScoreBadge score={job.score} fewSkills={job.fewSkills} />
        <p className="text-sm break-words text-neutral-600">
          {[job.company, job.department, job.location].filter(Boolean).join(" · ")}
        </p>
        <p className="mt-1 text-xs text-neutral-500">
          {SOURCE_LABELS[job.source]}
          {job.postedAt && (
            <>
              {" "}
              · Posted <LocalTime iso={job.postedAt.toISOString()} />
            </>
          )}
        </p>
      </div>
      <JobActions jobId={job.id} title={job.title} applicationId={job.applicationId} />
    </li>
  );
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const filters = parseFilters(await searchParams);
  const [boards, { jobs, total }, resumeCount] = await Promise.all([
    listTrackedBoards(user.id),
    listJobs(user.id, filters),
    countResumes(user.id),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Jobs</h1>
          <p className="mt-1 text-sm text-neutral-600">Postings from the companies you follow.</p>
        </div>
        <Link
          href="/jobs/boards"
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700"
        >
          Manage companies
        </Link>
      </div>

      {boards.length === 0 ? (
        <p className={EMPTY}>
          <Link href="/jobs/boards" className="font-medium text-neutral-900 underline">
            Follow a company
          </Link>{" "}
          to see its open roles here.
        </p>
      ) : (
        <>
          {resumeCount > 0 ? (
            <ScorePostings />
          ) : (
            <p className="mt-6 text-sm text-neutral-600">
              <Link href="/resumes" className="font-medium text-neutral-900 underline">
                Upload a resume
              </Link>{" "}
              to see how well each posting matches it.
            </p>
          )}
          {/* A plain GET form, so a search is a link that can be saved. Keyed, so the fields
              follow the URL when it changes. */}
          <form
            key={jobsUrl(filters)}
            action="/jobs"
            className="mt-4 grid items-end gap-4 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm sm:grid-cols-2 lg:grid-cols-5"
          >
            <label className={`${LABEL} sm:col-span-2`}>
              Search
              <input
                type="search"
                name="q"
                defaultValue={filters.q}
                maxLength={100}
                placeholder="Title, team or location"
                className={INPUT}
              />
            </label>
            <label className={LABEL}>
              Company
              <select name="board" defaultValue={filters.board ?? ""} className={INPUT}>
                <option value="">All</option>
                {boards.map(({ id, company }) => (
                  <option key={id} value={id}>
                    {company}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Source
              <select name="source" defaultValue={filters.source ?? ""} className={INPUT}>
                <option value="">All</option>
                {Object.entries(SOURCE_LABELS).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Status
              <select name="status" defaultValue={filters.status} className={INPUT}>
                <option value="open">Open</option>
                <option value="closed">Closed</option>
                <option value="all">All</option>
              </select>
            </label>
            <label className={LABEL}>
              Sort by
              <select name="sort" defaultValue={filters.sort} className={INPUT}>
                <option value="newest">Newest</option>
                <option value="best">Best matches</option>
              </select>
            </label>
            <label className={LABEL}>
              Minimum score
              <input
                type="number"
                name="min"
                min={1}
                max={100}
                defaultValue={filters.min}
                placeholder="Any"
                className={INPUT}
              />
            </label>
            <div className="flex items-center gap-4 sm:col-span-2 lg:col-span-5">
              <button
                type="submit"
                className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700"
              >
                Search
              </button>
              <Link href="/jobs" className="text-sm text-neutral-600 underline">
                Clear
              </Link>
              <p className="ml-auto text-sm text-neutral-600">
                {total === 1 ? "1 posting" : `${total.toLocaleString("en-US")} postings`}
              </p>
            </div>
          </form>

          {jobs.length === 0 ? (
            <p className={EMPTY}>No postings match.</p>
          ) : (
            <ul
              aria-label="Postings"
              className="mt-6 divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white px-6 shadow-sm"
            >
              {jobs.map((job) => (
                <JobRow key={job.id} job={job} />
              ))}
            </ul>
          )}

          {(pages > 1 || filters.page > 1) && (
            <nav aria-label="Pages" className="mt-6 flex justify-between text-sm text-neutral-600">
              {filters.page > 1 ? (
                <Link
                  href={jobsUrl({ ...filters, page: Math.min(filters.page - 1, pages) })}
                  className="underline"
                >
                  Previous
                </Link>
              ) : (
                <span />
              )}
              <span>
                Page {filters.page} of {pages}
              </span>
              {filters.page < pages ? (
                <Link href={jobsUrl({ ...filters, page: filters.page + 1 })} className="underline">
                  Next
                </Link>
              ) : (
                <span />
              )}
            </nav>
          )}
        </>
      )}
    </main>
  );
}
