"use client";

import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { z } from "zod";

import { WakingNote } from "./waking-note";

/*
 * Scores postings in the background, a few per request, until none are left. It lives in the
 * layout, so it carries on while the user moves between pages, but not once the tab is closed.
 * Scheduled runs score whatever is left then.
 */

type Scope = "early" | "all";
type State = {
  running: boolean;
  done: number;
  /** Null until the first reply says how many there are. */
  total: number | null;
  message?: string;
  error?: string;
};
type Scoring = State & {
  /** "early" is for after a sync or a new resume, and says nothing if there was nothing to do. */
  start: (scope: Scope) => void;
  stop: () => void;
};

const IDLE: State = { running: false, done: 0, total: null };
const FAILED = "The request didn't go through. Please try again.";
const replySchema = z.object({ scored: z.int(), left: z.int() });
const errorSchema = z.object({ error: z.string() });

const ScoringContext = createContext<Scoring | null>(null);

export function useScoring(): Scoring {
  const scoring = useContext(ScoringContext);
  if (!scoring) throw new Error("useScoring needs a ScoringProvider");
  return scoring;
}

async function scoreSome(scope: Scope, signal: AbortSignal) {
  const res = await fetch("/api/score-feed", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scope }),
    signal,
  });
  const body: unknown = await res.json();
  if (res.ok) return replySchema.parse(body);
  return { error: errorSchema.safeParse(body).data?.error ?? FAILED };
}

export function ScoringProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [state, setState] = useState<State>(IDLE);
  const run = useRef<AbortController | null>(null);
  /** Asked for during a run. There may be new postings or another resume, so it goes again. */
  const next = useRef<Scope | null>(null);

  const start = useCallback(
    (scope: Scope) => {
      if (run.current) {
        next.current = next.current === "all" ? "all" : scope;
        return;
      }
      const controller = new AbortController();
      run.current = controller;

      async function work() {
        let done = 0;
        let error: string | undefined;
        let current = scope;
        let explicit = scope === "all";
        setState({ ...IDLE, running: true });
        try {
          while (true) {
            const reply = await scoreSome(current, controller.signal);
            if ("error" in reply) {
              error = reply.error;
              break;
            }
            done += reply.scored;
            if (controller.signal.aborted) break;
            setState({ running: true, done, total: done + reply.left });
            // Without progress it would go on forever.
            if (reply.left > 0 && reply.scored > 0) continue;
            if (!next.current) break;
            current = next.current;
            explicit ||= current === "all";
            next.current = null;
          }
        } catch {
          // Stopped, or the request itself failed, for example because the browser is offline.
          if (!controller.signal.aborted) error = FAILED;
        }
        // A newer run may have started after this one was stopped.
        if (run.current === controller) {
          run.current = null;
          next.current = null;
          const none = explicit ? "Every open posting has been checked." : undefined;
          const stopped = controller.signal.aborted ? "Stopped. " : "";
          const checked = `${stopped}Checked ${done} ${done === 1 ? "posting" : "postings"}.`;
          setState({ ...IDLE, error, message: done > 0 || stopped ? checked : none });
        }
        // Only now, so the list doesn't move while it's being read.
        if (done > 0) router.refresh();
      }
      void work();
    },
    [router],
  );

  const stop = useCallback(() => run.current?.abort(), []);
  // Leaving the signed-in pages, for example by logging out.
  useEffect(() => stop, [stop]);

  const value = useMemo(() => ({ ...state, start, stop }), [state, start, stop]);
  return <ScoringContext.Provider value={value}>{children}</ScoringContext.Provider>;
}

/** A line under the header with the progress, or how it ended. */
export function ScoringStatus() {
  const { running, done, total, message, error, stop } = useScoring();
  const result = error ?? message;
  // The result goes away when the user moves on.
  const pathname = usePathname();
  const [seen, setSeen] = useState({ result, pathname });
  if (seen.result !== result) setSeen({ result, pathname });
  const isOld = seen.pathname !== pathname;

  return (
    <>
      {running && (
        <div className="border-b border-neutral-200 bg-white">
          <div className="mx-auto max-w-7xl px-4 py-2 text-sm text-neutral-600 sm:px-6">
            <div className="flex items-center gap-3">
              <span>
                {total === null
                  ? "Scoring postings…"
                  : `Scoring ${done.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`}
              </span>
              <progress
                aria-label="Scoring postings"
                className="h-1.5 w-32 accent-neutral-900"
                value={total === null ? undefined : done}
                max={total || 1}
              />
              <button type="button" onClick={stop} className="underline hover:text-neutral-900">
                Stop
              </button>
            </div>
            {total === null && <WakingNote />}
          </div>
        </div>
      )}
      <div aria-live="polite">
        {!running && result && !isOld && (
          <p
            className={`mx-auto max-w-7xl px-4 pt-3 text-sm sm:px-6 ${error ? "text-red-700" : "text-neutral-600"}`}
          >
            {result}
          </p>
        )}
      </div>
    </>
  );
}
