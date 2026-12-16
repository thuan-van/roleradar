"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useState,
  useTransition,
} from "react";

import { dismissJobAction } from "@/server/job-actions";

type Posting = { id: string; title: string };

const NOTICE_MS = 10_000;
const FAILED = "The request didn't go through. Please try again.";

const NoticeContext = createContext<(posting: Posting) => void>(() => {});

/** Call after dismissing a posting. Its row is gone by then, so the undo button lives here. */
export const useDismissNotice = () => useContext(NoticeContext);

export function DismissNotice({ children }: { children: ReactNode }) {
  const [posting, setPosting] = useState<Posting>();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  const show = useCallback((dismissed: Posting) => {
    setError(undefined);
    setPosting(dismissed);
  }, []);

  useEffect(() => {
    // Later, it can still be undone from the list of dismissed postings.
    const timer = setTimeout(() => setPosting(undefined), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [posting, error]);

  function undo({ id }: Posting) {
    startTransition(async () => {
      try {
        const result = await dismissJobAction(id, false);
        setError(result.error);
        if (!result.error) setPosting(undefined);
      } catch {
        setError(FAILED);
      }
    });
  }

  return (
    <NoticeContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 px-4">
        {posting && (
          <div className="pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-4 rounded-lg bg-neutral-900 px-4 py-3 text-sm text-white shadow-lg">
            <span className="min-w-0 truncate">{error ?? `Dismissed ${posting.title}`}</span>
            <button
              type="button"
              onClick={() => undo(posting)}
              disabled={pending}
              className="shrink-0 font-medium underline disabled:opacity-60"
            >
              Undo
            </button>
          </div>
        )}
      </div>
    </NoticeContext.Provider>
  );
}
