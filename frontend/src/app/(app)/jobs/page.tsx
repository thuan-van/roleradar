import type { Metadata } from "next";
import Link from "next/link";

import { SOURCE_LABELS } from "@/lib/boards/input";
import { type JobFilters, jobsUrl, parseFilters, showEverything } from "@/lib/jobs/filters";
import { isAwaitingSync, listTrackedBoards } from "@/server/boards";
import { requireUser } from "@/server/current-user";
import { type JobSummary, listJobs } from "@/server/jobs";
import { countResumes } from "@/server/resumes";

import { JobActions } from "./job-actions";
import { Pagination } from "./pagination";
import { RememberPlace } from "./return-to-list";
import { LanguageBadge, LevelBadge, MissingSkills, ScoreBadge } from "./score-badge";
import { ScorePostings } from "./score-postings";
import { TimeAgo } from "./time-ago";

export const metadata: Metadata = { title: "Jobs · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-accent";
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
        <ScoreBadge {...job} />
        <LevelBadge seniority={job.seniority} />
        <LanguageBadge isEnglish={job.isEnglish} />
        <p className="text-sm break-words text-neutral-600">
          {[job.company, job.department, job.location].filter(Boolean).join(" · ")}
        </p>
        <MissingSkills {...job} />
        <p className="mt-1 text-xs text-neutral-500">
          {SOURCE_LABELS[job.source]}
          {job.postedAt && (
            <>
              {" "}
              · Posted <TimeAgo date={job.postedAt} />
            </>
          )}
        </p>
      </div>
      <JobActions
        jobId={job.id}
        title={job.title}
        applicationId={job.applicationId}
        stage={job.stage}
        hasScore={job.score !== null && !job.outdated}
        reportId={job.reportId}
        dismissed={job.dismissed}
        canDismiss={job.canDismiss}
        applyUrl={job.closedAt ? null : job.url}
      />
    </li>
  );
}

/** A filter that applies at once. It's a link, so the result can be saved and shared. */
function Toggle({ on, filters, children }: { on: boolean; filters: JobFilters; children: string }) {
  return (
    <Link
      href={jobsUrl({ ...filters, page: 1 })}
      aria-current={on ? "true" : undefined}
      scroll={false}
      className={`rounded-full border px-3 py-1 text-sm ${
        on
          ? "border-accent bg-accent text-white"
          : "border-neutral-300 bg-white text-neutral-900 hover:bg-neutral-100"
      }`}
    >
      {`${on ? "✓" : "+"} ${children}`}
    </Link>
  );
}

export default async function JobsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const requested = parseFilters(await searchParams);
  const [boards, { jobs, total, hidden, abroad, dismissed, page, pages }, resumeCount] = await Promise.all([
    listTrackedBoards(user.id),
    listJobs(user.id, requested),
    countResumes(user.id),
  ]);
  const filters = { ...requested, page };
  const waiting = boards.filter(isAwaitingSync).length;

  return (
    <main className="mx-auto max-w-4xl px-6 py-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Jobs</h1>
          <p className="mt-1 text-sm text-neutral-600">Postings from the companies you follow.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {boards.length > 0 && resumeCount > 0 && <ScorePostings />}
          <Link
            href="/jobs/boards"
            className="rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark"
          >
            Manage companies
          </Link>
        </div>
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
          {waiting > 0 && (
            <p className="mt-6 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
              {waiting === 1 ? "1 company hasn't" : `${waiting} companies haven't`} been synced yet.
              Postings arrive with the next scheduled sync, or you can{" "}
              <Link href="/jobs/boards" className="font-medium underline">
                get them now
              </Link>
              .
            </p>
          )}
          {resumeCount === 0 && (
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
            className="mt-6 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
          >
            <div className="grid grid-cols-2 items-end gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
              <label className={`${LABEL} col-span-2 sm:col-span-1`}>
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
                Sort by
                <select name="sort" defaultValue={filters.sort} className={INPUT}>
                  <option value="best">Highest match</option>
                  <option value="newest">Newest</option>
                </select>
              </label>
              <button
                type="submit"
                className="col-span-2 h-[38px] rounded-lg bg-accent px-4 text-sm font-medium text-white hover:bg-accent-dark sm:col-span-1"
              >
                Search
              </button>
            </div>
            <div className="mt-3 flex items-start justify-between gap-4 text-sm">
              {/* Open when one of them is in use, so no filter is ever hidden. */}
              <details
                className="flex-1"
                open={Boolean(filters.source || filters.status !== "open" || filters.min)}
              >
                <summary className="w-fit cursor-pointer text-neutral-600 hover:text-neutral-900">
                  More filters
                </summary>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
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
                </div>
              </details>
              <Link href="/jobs" className="text-neutral-600 underline">
                Clear
              </Link>
            </div>
            {/* The toggles below, so a search keeps them. */}
            {filters.mid && <input type="hidden" name="mid" value="1" />}
            {filters.senior && <input type="hidden" name="senior" value="1" />}
            {filters.roles === "all" && <input type="hidden" name="roles" value="all" />}
            {filters.remote && <input type="hidden" name="remote" value="1" />}
            {filters.intl && <input type="hidden" name="intl" value="1" />}
            {filters.dismissed && <input type="hidden" name="dismissed" value="1" />}
          </form>

          <section aria-labelledby="showing" className="mt-6">
            <p id="showing" className="text-sm text-neutral-600">
              {filters.dismissed ? "Showing dismissed: " : "Showing "}
              {filters.remote && "remote "}
              {filters.roles === "all" ? "roles of every kind" : "engineering roles"}{" "}
              {filters.intl ? "in every country" : "in the US"}: intern, new grad and entry-level
              {filters.mid && ", mid-level"}
              {filters.senior && ", senior and above"}
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Toggle on={!filters.intl} filters={{ ...filters, intl: !filters.intl }}>
                US only
              </Toggle>
              <Toggle on={filters.remote} filters={{ ...filters, remote: !filters.remote }}>
                Remote
              </Toggle>
              <Toggle on={filters.mid} filters={{ ...filters, mid: !filters.mid }}>
                Mid-level
              </Toggle>
              <Toggle on={filters.senior} filters={{ ...filters, senior: !filters.senior }}>
                Senior / Staff+
              </Toggle>
              <Toggle
                on={filters.roles === "all"}
                filters={{ ...filters, roles: filters.roles === "all" ? "engineering" : "all" }}
              >
                Non-engineering
              </Toggle>
            </div>
            <p className="mt-3 text-sm text-neutral-600">
              {total === 1 ? "1 posting" : `${total.toLocaleString("en-US")} postings`}
              {abroad > 0 && (
                <>
                  {" "}
                  · {abroad.toLocaleString("en-US")} outside the US or not in English ·{" "}
                  <Link
                    href={jobsUrl({ ...filters, intl: true, page: 1 })}
                    scroll={false}
                    className="font-medium text-neutral-900 underline"
                  >
                    Include international
                  </Link>
                </>
              )}
              {hidden > 0 && (
                <>
                  {" "}
                  · {hidden.toLocaleString("en-US")} at other levels or in other roles ·{" "}
                  <Link
                    href={jobsUrl(showEverything(filters))}
                    scroll={false}
                    className="font-medium text-neutral-900 underline"
                  >
                    Show all
                  </Link>
                </>
              )}
              {(dismissed > 0 || filters.dismissed) && (
                <>
                  {" "}
                  {!filters.dismissed && <>· {dismissed.toLocaleString("en-US")} dismissed </>}·{" "}
                  <Link
                    href={jobsUrl({ ...filters, dismissed: !filters.dismissed, page: 1 })}
                    scroll={false}
                    className="font-medium text-neutral-900 underline"
                  >
                    {filters.dismissed ? "Back to the feed" : "Show dismissed"}
                  </Link>
                </>
              )}
            </p>
          </section>

          {jobs.length === 0 ? (
            <p className={EMPTY}>
              {waiting === boards.length ? "No postings yet." : "No postings match."}
            </p>
          ) : (
            <RememberPlace url={jobsUrl(filters)}>
              <ul
                aria-label="Postings"
                className="mt-6 divide-y divide-neutral-200 rounded-xl border border-neutral-200 bg-white px-6 shadow-sm"
              >
                {jobs.map((job) => (
                  <JobRow key={job.id} job={job} />
                ))}
              </ul>
            </RememberPlace>
          )}

          <Pagination filters={filters} pages={pages} />
        </>
      )}
    </main>
  );
}
