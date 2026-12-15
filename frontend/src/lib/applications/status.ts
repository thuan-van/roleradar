import type { ApplicationStatus } from "@/db/schema";

/** Pipeline stages in board order. `satisfies` keeps the values in step with the database enum. */
export const APPLICATION_STATUSES = [
  "saved",
  "applied",
  "oa",
  "interview",
  "offer",
  "rejected",
] as const satisfies readonly ApplicationStatus[];

// Record<ApplicationStatus, …> makes a status added to the schema a type error until it's labeled.
export const STATUS_LABELS: Record<ApplicationStatus, string> = {
  saved: "Saved",
  applied: "Applied",
  oa: "OA",
  interview: "Interview",
  offer: "Offer",
  rejected: "Rejected",
};
