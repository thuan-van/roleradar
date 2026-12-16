"use client";

import { useState, useTransition } from "react";

import { deleteApplicationAction } from "@/server/application-actions";
import { useReadOnly } from "../../read-only";

export function DeleteButton({ id }: { id: string }) {
  const readOnly = useReadOnly();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();

  function remove() {
    if (!window.confirm("Delete this application and its history? This can't be undone.")) return;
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
        className="text-sm text-red-700 hover:underline disabled:opacity-60"
      >
        Delete application
      </button>
      {error && (
        <p role="alert" className="mt-1 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
