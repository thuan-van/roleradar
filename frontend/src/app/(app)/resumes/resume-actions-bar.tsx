"use client";

import { useState, useTransition } from "react";

import {
  activateResumeAction,
  deleteResumeAction,
  type ResumeActionResult,
} from "@/server/resume-actions";

import { useScoring } from "../scoring";
import { useReadOnly } from "../read-only";

/** Shows which resume is active, with controls to activate or delete this one. */
export function ResumeActionsBar({
  id,
  fileName,
  isActive,
}: {
  id: string;
  fileName: string;
  isActive: boolean;
}) {
  const { start } = useScoring();
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function run(action: (id: string) => Promise<ResumeActionResult>, onDone?: () => void) {
    startTransition(async () => {
      const result = await action(id);
      setError(result?.error);
      if (!result?.error) onDone?.();
    });
  }

  function remove() {
    const message = `Delete ${fileName}? Its match scores are deleted too. Your applications aren't affected.`;
    if (window.confirm(message)) run(deleteResumeAction);
  }

  return (
    <div className="text-sm">
      <div className="flex items-center gap-4">
        {isActive ? (
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 ring-1 ring-emerald-200">
            Active
          </span>
        ) : (
          <button
            type="button"
            disabled={pending || readOnly}
            onClick={() => run(activateResumeAction, () => start("early"))}
            aria-label={`Make ${fileName} active`}
            className="text-neutral-700 hover:underline disabled:opacity-60"
          >
            Make active
          </button>
        )}
        <button
          type="button"
          disabled={pending || readOnly}
          onClick={remove}
          aria-label={`Delete ${fileName}`}
          className="text-red-700 hover:underline disabled:opacity-60"
        >
          Delete
        </button>
      </div>
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
