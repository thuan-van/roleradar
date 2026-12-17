"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import {
  applicationIdSchema,
  createSchema,
  detailsSchema,
  moveSchema,
} from "@/lib/applications/validation";
import {
  createApplication,
  deleteApplication,
  moveApplication,
  saveJobAsApplication,
  updateApplication,
} from "@/server/applications";
import { requireEditor } from "@/server/current-user";

/*
 * Server actions are public endpoints: anyone can call them with any arguments. Each one
 * therefore takes the user from the session and validates everything else.
 */

const FIELDS = ["company", "roleTitle", "jobUrl", "appliedDate", "notes"] as const;

export type ApplicationFormValues = Record<(typeof FIELDS)[number], string>;
export type ApplicationFormState = { error?: string; saved?: boolean };
export type ActionResult = { error?: string };

const UNEXPECTED = "Something went wrong. Please try again.";
const NOT_FOUND = "This application no longer exists.";
const POSTING_NOT_FOUND = "This posting is no longer available.";

function readValues(formData: FormData): ApplicationFormValues {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  return Object.fromEntries(FIELDS.map((name) => [name, text(name)])) as ApplicationFormValues;
}

function logFailure(action: string, error: unknown) {
  // The driver's message can include the user's data, so log only the error type.
  console.error(`${action} failed:`, error instanceof Error ? error.name : "unknown error");
}

export async function createApplicationAction(
  _state: ApplicationFormState,
  formData: FormData,
): Promise<ApplicationFormState> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = createSchema.safeParse({
    ...readValues(formData),
    status: formData.get("status"),
    localDate: formData.get("localDate") ?? undefined,
  });
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    await createApplication(user.id, parsed.data);
  } catch (error) {
    logFailure("Creating application", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/applications");
  redirect("/applications");
}

/** Adds an ingested posting to the pipeline. Doing it twice returns the same application. */
export async function saveJobAction(jobId: string): Promise<{ id: string } | { error: string }> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = applicationIdSchema.safeParse(jobId);
  if (!parsed.success) return { error: POSTING_NOT_FOUND };

  let id: string | null;
  try {
    id = await saveJobAsApplication(user.id, parsed.data);
  } catch (error) {
    logFailure("Saving a posting", error);
    return { error: UNEXPECTED };
  }
  if (!id) return { error: POSTING_NOT_FOUND };
  revalidatePath("/applications");
  revalidatePath("/jobs", "layout");
  return { id };
}

export async function updateApplicationAction(
  _state: ApplicationFormState,
  formData: FormData,
): Promise<ApplicationFormState> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const id = applicationIdSchema.safeParse(formData.get("id"));
  if (!id.success) return { error: NOT_FOUND };
  const parsed = detailsSchema.safeParse(readValues(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  try {
    if (!(await updateApplication(user.id, id.data, parsed.data))) {
      return { error: NOT_FOUND };
    }
  } catch (error) {
    logFailure("Updating application", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/applications");
  revalidatePath(`/applications/${id.data}`);
  return { saved: true };
}

export async function moveApplicationAction(input: {
  id: string;
  status: string;
  localDate?: string;
}): Promise<ActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return { error: UNEXPECTED };

  const { id, status, localDate } = parsed.data;
  try {
    if (!(await moveApplication(user.id, id, status, localDate))) return { error: NOT_FOUND };
  } catch (error) {
    logFailure("Moving application", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/applications");
  revalidatePath(`/applications/${id}`);
  return {};
}

export async function deleteApplicationAction(id: string): Promise<ActionResult> {
  const user = await requireEditor();
  if ("error" in user) return user;
  const parsed = applicationIdSchema.safeParse(id);
  if (!parsed.success) return { error: NOT_FOUND };

  try {
    // Already gone (or never this user's) ends in the same place, so the result is ignored.
    await deleteApplication(user.id, parsed.data);
  } catch (error) {
    logFailure("Deleting application", error);
    return { error: UNEXPECTED };
  }
  revalidatePath("/applications");
  // Its posting can be saved again.
  revalidatePath("/jobs", "layout");
  redirect("/applications");
}
