"use client";

import { useOptimistic, useState, useTransition } from "react";

import type { ApplicationStatus } from "@/db/schema";
import { toLocalDate } from "@/lib/applications/local-date";
import { APPLICATION_STATUSES, STATUS_LABELS } from "@/lib/applications/status";
import { moveApplicationAction } from "@/server/application-actions";
import { useReadOnly } from "./read-only";

export function StatusSelect({
  id,
  status,
  label,
}: {
  id: string;
  status: ApplicationStatus;
  label: string;
}) {
  const [shown, setShown] = useOptimistic(status);
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function move(next: ApplicationStatus) {
    startTransition(async () => {
      setShown(next);
      // The browser's date, so a late-evening move isn't stamped with tomorrow's UTC date.
      const result = await moveApplicationAction({ id, status: next, localDate: toLocalDate() });
      setError(result.error);
    });
  }

  return (
    <div>
      <select
        aria-label={label}
        value={shown}
        disabled={pending || readOnly}
        onChange={(event) => move(event.target.value as ApplicationStatus)}
        className="w-full rounded-md border border-neutral-300 bg-white px-2 py-1 text-sm text-neutral-700 disabled:opacity-60"
      >
        {APPLICATION_STATUSES.map((value) => (
          <option key={value} value={value}>
            {STATUS_LABELS[value]}
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
