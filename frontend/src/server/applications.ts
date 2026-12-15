import "server-only";

import { and, asc, desc, eq, sql } from "drizzle-orm";

import { getDb, schema } from "@/db";
import type { Application, ApplicationEvent, ApplicationStatus } from "@/db/schema";
import type { ApplicationDetails, NewApplicationInput } from "@/lib/applications/validation";

/*
 * Every function takes the user id first, and every statement on `applications` filters on it.
 * Callers must pass the id from requireUser(), never one from a form or URL. A missing
 * application and someone else's are indistinguishable to the caller (null / false).
 */

const { applications, applicationEvents } = schema;

const owned = (userId: string, id: string) =>
  and(eq(applications.id, id), eq(applications.userId, userId));

/** An application first marked "applied" without a date gets today's, in the user's time zone. */
const fillAppliedDate = (status: ApplicationStatus, current: string | null, localDate: string) =>
  status === "applied" ? (current ?? localDate) : current;

export type ApplicationCard = Pick<
  Application,
  "id" | "company" | "roleTitle" | "status" | "appliedDate"
>;

export async function listApplications(userId: string): Promise<ApplicationCard[]> {
  return getDb()
    .select({
      id: applications.id,
      company: applications.company,
      roleTitle: applications.roleTitle,
      status: applications.status,
      appliedDate: applications.appliedDate,
    })
    .from(applications)
    .where(eq(applications.userId, userId))
    .orderBy(desc(applications.updatedAt));
}

export async function getApplication(
  userId: string,
  id: string,
): Promise<(Application & { events: ApplicationEvent[] }) | null> {
  const application = await getDb().query.applications.findFirst({
    where: owned(userId, id),
    with: { events: { orderBy: asc(applicationEvents.createdAt) } },
  });
  return application ?? null;
}

export async function createApplication(
  userId: string,
  { localDate, ...input }: NewApplicationInput,
): Promise<string> {
  return getDb().transaction(async (tx) => {
    const [created] = await tx
      .insert(applications)
      .values({
        ...input,
        userId,
        appliedDate: fillAppliedDate(input.status, input.appliedDate, localDate),
      })
      .returning({ id: applications.id });
    await tx
      .insert(applicationEvents)
      .values({ applicationId: created.id, fromStatus: null, toStatus: input.status });
    return created.id;
  });
}

/** Edits everything except status, so a stale form can't undo a move. */
export async function updateApplication(
  userId: string,
  id: string,
  details: ApplicationDetails,
): Promise<boolean> {
  const updated = await getDb()
    .update(applications)
    .set({ ...details, updatedAt: sql`now()` })
    .where(owned(userId, id))
    .returning({ id: applications.id });
  return updated.length > 0;
}

/** Changes status and records it in the history. Moving to the current status does nothing. */
export async function moveApplication(
  userId: string,
  id: string,
  status: ApplicationStatus,
  localDate: string,
): Promise<boolean> {
  return getDb().transaction(async (tx) => {
    // Locked until commit, so simultaneous moves queue up and each records the true previous status.
    const [current] = await tx
      .select({ status: applications.status, appliedDate: applications.appliedDate })
      .from(applications)
      .where(owned(userId, id))
      .for("update");
    if (!current) return false;
    if (current.status === status) return true;

    await tx
      .update(applications)
      .set({
        status,
        appliedDate: fillAppliedDate(status, current.appliedDate, localDate),
        updatedAt: sql`now()`,
      })
      .where(owned(userId, id));
    await tx
      .insert(applicationEvents)
      .values({ applicationId: id, fromStatus: current.status, toStatus: status });
    return true;
  });
}

export async function deleteApplication(userId: string, id: string): Promise<boolean> {
  const deleted = await getDb()
    .delete(applications)
    .where(owned(userId, id))
    .returning({ id: applications.id });
  return deleted.length > 0;
}
