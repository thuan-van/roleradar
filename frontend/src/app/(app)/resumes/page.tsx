import type { Metadata } from "next";
import Link from "next/link";

import { requireUser } from "@/server/current-user";
import { listResumes } from "@/server/resumes";

import { LocalTime } from "../local-time";
import { ResumeActionsBar } from "./resume-actions-bar";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "Resumes · RoleRadar" };

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

export default async function ResumesPage() {
  const user = await requireUser();
  const resumes = await listResumes(user.id);

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <h1 className="text-2xl font-semibold tracking-tight text-neutral-900">Resumes</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Your active resume is the one scored when you match a job.
      </p>

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <UploadForm />
      </section>

      {resumes.length === 0 ? (
        <p className="mt-6 rounded-xl border border-dashed border-neutral-300 bg-white px-6 py-12 text-center text-sm text-neutral-600">
          No resumes yet
        </p>
      ) : (
        <ul aria-label="Your resumes" className="mt-6 space-y-3">
          {resumes.map((resume) => (
            <li
              key={resume.id}
              className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-xl border border-neutral-200 bg-white p-4 shadow-sm"
            >
              <div className="min-w-0">
                <Link
                  href={`/resumes/${resume.id}`}
                  className="font-medium break-words text-neutral-900 hover:underline"
                >
                  {resume.fileName}
                </Link>
                <p className="text-xs text-neutral-500">
                  Uploaded <LocalTime iso={resume.createdAt.toISOString()} />
                </p>
              </div>
              <ResumeActionsBar
                id={resume.id}
                fileName={resume.fileName}
                isActive={resume.isActive}
              />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
