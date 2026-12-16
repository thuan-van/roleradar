"use client";

import { type FormEvent, startTransition, useActionState, useState } from "react";

import { toLocalDate } from "@/lib/applications/local-date";
import { APPLICATION_STATUSES, STATUS_LABELS } from "@/lib/applications/status";
import {
  type ApplicationFormState,
  type ApplicationFormValues,
  createApplicationAction,
  updateApplicationAction,
} from "@/server/application-actions";
import { useReadOnly } from "../read-only";

const INPUT =
  "mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-neutral-900 outline-none focus:border-neutral-900";
const LABEL = "block text-sm font-medium text-neutral-700";

const EMPTY: ApplicationFormValues = {
  company: "",
  roleTitle: "",
  jobUrl: "",
  appliedDate: "",
  notes: "",
};

/** Creates an application, or edits `application` when given. */
export function ApplicationForm({
  application,
}: {
  application?: { id: string; values: ApplicationFormValues };
}) {
  const readOnly = useReadOnly();
  const [state, formAction, pending] = useActionState(
    (previous: ApplicationFormState, formData: FormData) => {
      if (application) return updateApplicationAction(previous, formData);
      formData.set("localDate", toLocalDate());
      return createApplicationAction(previous, formData);
    },
    {},
  );
  const values = application?.values ?? EMPTY;

  // Moving to Applied (outside this form) can fill in the date. Pick that up without touching
  // the other fields, so saving the form afterwards doesn't blank the date again.
  const [appliedDate, setAppliedDate] = useState(values.appliedDate);
  const [storedDate, setStoredDate] = useState(values.appliedDate);
  if (storedDate !== values.appliedDate) {
    setStoredDate(values.appliedDate);
    setAppliedDate(values.appliedDate);
  }

  // Not <form action>: React resets the form after an action, losing input on an error.
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    startTransition(() => formAction(formData));
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {state.error && (
        <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {state.error}
        </p>
      )}
      {application && <input type="hidden" name="id" value={application.id} />}
      <label className={LABEL}>
        Company
        <input name="company" required maxLength={200} defaultValue={values.company} className={INPUT} />
      </label>
      <label className={LABEL}>
        Role
        <input
          name="roleTitle"
          required
          maxLength={200}
          defaultValue={values.roleTitle}
          className={INPUT}
        />
      </label>
      <label className={LABEL}>
        Job URL
        <input
          name="jobUrl"
          type="url"
          placeholder="https://"
          defaultValue={values.jobUrl}
          className={INPUT}
        />
      </label>
      <div className="grid gap-4 sm:grid-cols-2">
        {!application && (
          <label className={LABEL}>
            Status
            <select name="status" defaultValue="saved" className={INPUT}>
              {APPLICATION_STATUSES.map((status) => (
                <option key={status} value={status}>
                  {STATUS_LABELS[status]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className={LABEL}>
          Applied date
          <input
            name="appliedDate"
            type="date"
            value={appliedDate}
            onChange={(event) => setAppliedDate(event.target.value)}
            className={INPUT}
          />
        </label>
      </div>
      <label className={LABEL}>
        Notes
        <textarea
          name="notes"
          rows={5}
          maxLength={10_000}
          defaultValue={values.notes}
          className={INPUT}
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending || readOnly}
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white hover:bg-neutral-700 disabled:opacity-60"
        >
          {pending ? "Saving…" : application ? "Save changes" : "Add application"}
        </button>
        {state.saved && !pending && (
          <p role="status" className="text-sm text-emerald-700">
            Saved
          </p>
        )}
      </div>
    </form>
  );
}
