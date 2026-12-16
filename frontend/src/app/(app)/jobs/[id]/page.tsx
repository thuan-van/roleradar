import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { z } from "zod";

import { SOURCE_LABELS } from "@/lib/boards/input";
import { isDemoUrl } from "@/lib/jobs/demo-posting";
import { requireUser } from "@/server/current-user";
import { getJob } from "@/server/jobs";

import { JobActions } from "../job-actions";
import { BackToList } from "../return-to-list";
import { LanguageBadge, LevelBadge, MissingSkills, ScoreBadge } from "../score-badge";
import { TimeAgo } from "../time-ago";

export const metadata: Metadata = { title: "Posting · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  // The same 404 for a malformed id, a missing posting and one from a board they don't follow.
  const job = id.success ? await getJob(user.id, id.data) : null;
  if (!job) notFound();

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <BackToList />
      <h1 className="mt-2 text-2xl font-semibold tracking-tight break-words text-neutral-900">
        {job.title}
      </h1>
      <p className="mt-1 break-words text-neutral-600">
        {[job.company, job.department, job.location].filter(Boolean).join(" · ")}
        <ScoreBadge {...job} />
        <LevelBadge seniority={job.seniority} />
        <LanguageBadge isEnglish={job.isEnglish} />
      </p>
      <MissingSkills {...job} />
      <p className="mt-1 text-sm text-neutral-500">
        {job.postedAt && (
          <>
            Posted <TimeAgo date={job.postedAt} />
          </>
        )}
        {job.postedAt && !isDemoUrl(job.url) && " · "}
        {!isDemoUrl(job.url) && (
          <a
            href={job.url}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-neutral-900"
          >
            View original on {SOURCE_LABELS[job.source]}
          </a>
        )}
      </p>
      {job.closedAt && (
        <p className="mt-6 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          This posting is no longer on the company&apos;s job board.
        </p>
      )}
      <div className="mt-6">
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
      </div>

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 id="description" className="mb-4 font-semibold text-neutral-900">
          Description
        </h2>
        {job.description ? (
          <pre
            aria-labelledby="description"
            className="font-sans text-sm break-words whitespace-pre-wrap text-neutral-800"
          >
            {job.description}
          </pre>
        ) : (
          <p className="text-sm text-neutral-500">This posting has no description.</p>
        )}
      </section>
    </main>
  );
}
