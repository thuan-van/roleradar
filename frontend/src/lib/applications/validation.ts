import { z } from "zod";

import { toUtcDate } from "./local-date";
import { APPLICATION_STATUSES } from "./status";

const requiredText = (label: string) =>
  z.string().trim().min(1, `${label} is required`).max(200, `${label} is too long`);

/** Forms submit "" for an empty optional field; store null instead. */
const emptyToNull = (value: unknown) =>
  typeof value === "string" && value.trim() === "" ? null : value;

// Only http(s): a stored javascript: link would run code when clicked.
const jobUrl = z
  .string()
  .trim()
  .max(2000, "Job URL is too long")
  .pipe(z.url({ protocol: /^https?$/, error: "Job URL must start with http:// or https://" }));

const isoDate = z.iso.date("Enter a valid date");

/** The user's own calendar date, sent by the browser. Falls back to the UTC date if omitted. */
const localDate = isoDate.optional().transform((value) => value ?? toUtcDate());

export const applicationIdSchema = z.uuid();

export const detailsSchema = z.object({
  company: requiredText("Company"),
  roleTitle: requiredText("Role"),
  jobUrl: z.preprocess(emptyToNull, jobUrl.nullable()),
  appliedDate: z.preprocess(emptyToNull, isoDate.nullable()),
  notes: z.preprocess(emptyToNull, z.string().max(10_000, "Notes are too long").nullable()),
});

export const createSchema = detailsSchema.extend({
  status: z.enum(APPLICATION_STATUSES),
  localDate,
});

export const moveSchema = z.object({
  id: applicationIdSchema,
  status: z.enum(APPLICATION_STATUSES),
  localDate,
});

export type ApplicationDetails = z.infer<typeof detailsSchema>;
export type NewApplicationInput = z.infer<typeof createSchema>;
