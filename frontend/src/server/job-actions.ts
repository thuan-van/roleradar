"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { moveSchema } from "@/lib/applications/validation";
import { getApplication, moveApplication, saveJobAsApplication } from "@/server/applications";
import { requireEditor } from "@/server/current-user";
import { dismissJob, restoreJob } from "@/server/jobs";
import { logFailure } from "@/server/log-failure";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

const UNEXPECTED = "Something went wrong. Please try again.";
const POSTING_NOT_FOUND = "This posting is no longer available.";

const idSchema = z.uuid();

/** Hides a posting from the feed, or shows it again. */
export async function dismissJobAction(
  jobId: string,
  dismissed: boolean,
): Promise<{ error?: string }> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const id = idSchema.safeParse(jobId);
  if (!id.success) return { error: POSTING_NOT_FOUND };

  try {
    if (dismissed !== true) await restoreJob(user.id, id.data);
    else if (!(await dismissJob(user.id, id.data))) return { error: POSTING_NOT_FOUND };
  } catch (error) {
    logFailure("Dismissing a posting", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/jobs", "layout");
  return {};
}

/**
 * Adds a posting to the pipeline as applied, or moves it there from saved. One that's further
 * along stays where it is.
 */
export async function markAppliedAction(
  jobId: string,
  localDate: string,
): Promise<{ error?: string }> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = moveSchema.safeParse({ id: jobId, status: "applied", localDate });
  if (!parsed.success) return { error: POSTING_NOT_FOUND };

  try {
    const id = await saveJobAsApplication(user.id, parsed.data.id);
    if (!id) return { error: POSTING_NOT_FOUND };
    if ((await getApplication(user.id, id))?.status === "saved") {
      await moveApplication(user.id, id, "applied", parsed.data.localDate);
    }
  } catch (error) {
    logFailure("Marking a posting as applied", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/applications");
  revalidatePath("/jobs", "layout");
  return {};
}
