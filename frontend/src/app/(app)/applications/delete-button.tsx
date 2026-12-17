"use client";

import { useState, useTransition } from "react";

import { deleteApplicationAction } from "@/server/application-actions";
import { useReadOnly } from "../read-only";

export function DeleteButton({
  id,
  text,
  label,
  question,
}: {
  id: string;
  text: string;
  /** For screen readers, when the text alone doesn't say which application. */
  label?: string;
  question: string;
}) {
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function remove() {
    if (!window.confirm(question)) return;
    startTransition(async () => {
      const result = await deleteApplicationAction(id);
      setError(result?.error);
    });
  }

  return (
    <div>
      <button
        type="button"
        onClick={remove}
        disabled={pending || readOnly}
        aria-label={label}
        className="text-sm text-red-700 hover:underline disabled:opacity-60"
      >
        {text}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
