"use client";

import { useEffect, useState } from "react";

const SLOW_AFTER_MS = 5_000;

/** Show while waiting for FastAPI. On free hosting it sleeps when idle; see backend-client.ts. */
export function WakingNote() {
  const [isSlow, setIsSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    // Not role="status": the form's own result may appear a moment before this goes away.
    <div aria-live="polite">
      {isSlow && (
        <p className="mt-2 text-sm text-neutral-600">
          The server may have been asleep. This can take up to a minute.
        </p>
      )}
    </div>
  );
}
