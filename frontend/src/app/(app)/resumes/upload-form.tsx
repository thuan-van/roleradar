"use client";

import { type FormEvent, useState, useTransition } from "react";

import { MAX_UPLOAD_BYTES, TOO_LARGE } from "@/lib/resumes/upload";
import { uploadResumeAction } from "@/server/resume-actions";

import { useScoring } from "../scoring";
import { WakingNote } from "../waking-note";
import { useReadOnly } from "../read-only";

export function UploadForm() {
  const { start } = useScoring();
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<{ error?: string; uploaded?: boolean }>({});

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const file = formData.get("file");
    // Checked here for a fast answer, and again on the server.
    if (file instanceof File && file.size > MAX_UPLOAD_BYTES) {
      setResult({ error: TOO_LARGE });
      return;
    }
    setResult({});
    startTransition(async () => {
      try {
        const { error } = await uploadResumeAction(formData);
        setResult(error ? { error } : { uploaded: true });
        if (error) return;
        form.reset();
        // The first resume becomes the active one. For any other, nothing needs a score.
        start("early");
      } catch {
        // The request itself failed: offline, or refused before reaching the action.
        setResult({ error: "The upload didn't go through. Please try again." });
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <label className="block text-sm font-medium text-neutral-700">
        Resume (PDF, up to 4 MB)
        <input
          name="file"
          type="file"
          accept="application/pdf,.pdf"
          required
          className="mt-2 block w-full text-sm text-neutral-700 file:mr-3 file:rounded-lg file:border file:border-solid file:border-neutral-300 file:bg-white file:px-3 file:py-2 file:text-sm file:font-medium file:text-neutral-900"
        />
      </label>
      <button
        type="submit"
        disabled={pending || readOnly}
        className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60"
      >
        {pending ? "Reading resume…" : "Upload"}
      </button>
      {pending && <WakingNote />}
      {result.error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {result.error}
        </p>
      )}
      {result.uploaded && (
        <p role="status" className="text-sm text-emerald-700">
          Resume uploaded
        </p>
      )}
    </form>
  );
}
