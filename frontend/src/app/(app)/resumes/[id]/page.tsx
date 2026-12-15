import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";

import { requireUser } from "@/server/current-user";
import { getResume } from "@/server/resumes";

import { LocalTime } from "../../local-time";
import { ResumeActionsBar } from "../resume-actions-bar";

export const metadata: Metadata = { title: "Resume · RoleRadar" };

export default async function ResumePage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = z.uuid().safeParse((await params).id);
  // The same 404 for a malformed id, a missing resume and someone else's.
  const resume = id.success ? await getResume(user.id, id.data) : null;
  if (!resume) notFound();

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <Link href="/resumes" className="text-sm text-neutral-600 hover:text-neutral-900">
        ← All resumes
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight break-words text-neutral-900">
        {resume.fileName}
      </h1>
      <p className="mt-1 mb-4 text-sm text-neutral-500">
        Uploaded <LocalTime iso={resume.createdAt.toISOString()} />
      </p>
      <ResumeActionsBar id={resume.id} fileName={resume.fileName} isActive={resume.isActive} />

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 id="extracted-text" className="font-semibold text-neutral-900">
          Extracted text
        </h2>
        <p className="mt-1 mb-4 text-sm text-neutral-500">
          This is what job matching will read. If something important is missing, try exporting the
          PDF again from your editor.
        </p>
        <pre
          aria-labelledby="extracted-text"
          className="font-sans text-sm break-words whitespace-pre-wrap text-neutral-800"
        >
          {resume.rawText}
        </pre>
      </section>
    </main>
  );
}
