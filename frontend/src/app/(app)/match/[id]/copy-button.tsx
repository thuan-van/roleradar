"use client";

import { useState } from "react";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"Copy" | "Copied" | "Couldn't copy">("Copy");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus("Copied");
    } catch {
      // Clipboard access can be refused, and is missing on plain http.
      setStatus("Couldn't copy");
    }
    setTimeout(() => setStatus("Copy"), 2000);
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={status === "Copy" ? label : status}
      className="shrink-0 text-sm text-neutral-600 underline hover:text-neutral-900"
    >
      {status}
    </button>
  );
}
