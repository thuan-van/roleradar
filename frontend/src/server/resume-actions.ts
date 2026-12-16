"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";

import {
  cleanFileName,
  extractionErrorMessage,
  MAX_RESUMES,
  MAX_UPLOAD_BYTES,
  TOO_LARGE,
  TOO_MANY_UPLOADS_DAY,
  TOO_MANY_UPLOADS_HOUR,
  UNAVAILABLE,
} from "@/lib/resumes/upload";
import { backendFetch, wakeBackend } from "@/server/backend-client";
import { requireEditor } from "@/server/current-user";
import { refundUploadAttempt, takeUploadAttempt } from "@/server/rate-limit";
import { activateResume, countResumes, createResume, deleteResume } from "@/server/resumes";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

export type ResumeActionResult = { error?: string };

const UNEXPECTED = "Something went wrong. Please try again.";
const NOT_FOUND = "This resume no longer exists.";
const LIMIT_REACHED = `You can keep up to ${MAX_RESUMES} resumes. Delete one to add another.`;

// FastAPI allows 30 seconds of parsing, and an upload may first wait for others to finish.
const EXTRACTION_TIMEOUT_MS = 45_000;

const idSchema = z.uuid();
const extractionSchema = z.object({ text: z.string().min(1) });

function logFailure(action: string, error: unknown) {
  // The driver's message can include the resume's text, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

async function extractText(file: File): Promise<{ text: string } | { error: string }> {
  try {
    const res = await backendFetch("/api/v1/resumes/extract", {
      method: "POST",
      headers: { "Content-Type": "application/pdf" },
      body: await file.arrayBuffer(),
      signal: AbortSignal.timeout(EXTRACTION_TIMEOUT_MS),
    });
    const body: unknown = await res.json();
    return res.ok ? extractionSchema.parse(body) : { error: extractionErrorMessage(body) };
  } catch (error) {
    logFailure("Extracting resume text", error);
    return { error: UNAVAILABLE };
  }
}

export async function uploadResumeAction(formData: FormData): Promise<ResumeActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const file = formData.get("file");
  if (!(file instanceof File) || (file.size === 0 && file.name === "")) {
    return { error: "Choose a PDF to upload." };
  }
  if (file.size > MAX_UPLOAD_BYTES) return { error: TOO_LARGE };

  try {
    // createResume() enforces the limit. This only avoids parsing a file that can't be saved.
    if ((await countResumes(user.id)) >= MAX_RESUMES) return { error: LIMIT_REACHED };

    // Before anything reaches FastAPI, so a refused upload costs it nothing.
    const attempt = await takeUploadAttempt(user.id);
    if (attempt !== "allowed") {
      return { error: attempt === "day" ? TOO_MANY_UPLOADS_DAY : TOO_MANY_UPLOADS_HOUR };
    }
    if (!(await wakeBackend())) {
      await refundUploadAttempt(user.id);
      return { error: UNAVAILABLE };
    }

    const extracted = await extractText(file);
    if ("error" in extracted) return extracted;

    const id = await createResume(user.id, {
      fileName: cleanFileName(file.name),
      rawText: extracted.text,
    });
    if (!id) return { error: LIMIT_REACHED };
  } catch (error) {
    logFailure("Saving resume", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/resumes");
  return {};
}

export async function activateResumeAction(id: string): Promise<ResumeActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  try {
    if (!(await activateResume(user.id, parsed.data))) return { error: NOT_FOUND };
  } catch (error) {
    logFailure("Activating resume", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/resumes", "layout");
  return {};
}

export async function deleteResumeAction(id: string): Promise<ResumeActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = idSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  try {
    // Already gone (or never this user's) ends in the same place, so the result is ignored.
    await deleteResume(user.id, parsed.data);
  } catch (error) {
    logFailure("Deleting resume", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/resumes", "layout");
  redirect("/resumes");
}
