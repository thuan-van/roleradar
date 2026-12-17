"use client";

import { useEffect, useRef, useState } from "react";

import { type BoardActionResult, syncBoardAction } from "@/server/board-actions";

import { useScoring } from "../../scoring";
import { WakingNote } from "../../waking-note";
import { useReadOnly } from "../../read-only";

type Board = { id: string; company: string; isAwaitingSync: boolean };

/**
 * Syncs every board, or only those that have never been synced. One after another, as the server
 * would insist. Paused ones are left out.
 */
export function SyncAll({ boards: all }: { boards: Board[] }) {
  const waiting = all.filter((board) => board.isAwaitingSync);
  const readOnly = useReadOnly();
  const { start } = useScoring();
  const [progress, setProgress] = useState<{ index: number; boards: Board[] }>();
  const [result, setResult] = useState<{ message?: string; error?: string }>({});
  const isOpen = useRef(true);
  useEffect(() => {
    isOpen.current = true;
    return () => {
      isOpen.current = false;
    };
  }, []);

  async function sync(boards: Board[]) {
    setResult({});
    const count = { synced: 0, recent: 0, failed: 0 };
    let error: string | undefined;
    for (const [index, { id }] of boards.entries()) {
      // Leaving the page stops after the current board.
      if (!isOpen.current) break;
      setProgress({ index, boards });
      let reply: BoardActionResult;
      try {
        reply = await syncBoardAction(id);
      } catch {
        // The request itself failed, for example because the browser is offline.
        error = "The request didn't go through. Please try again.";
        break;
      }
      if (reply.status === "unavailable") {
        error = reply.error;
        break;
      }
      count[reply.status ?? "failed"] += 1;
    }
    setProgress(undefined);
    const parts = [
      count.synced > 0 && `Synced ${count.synced}`,
      count.recent > 0 && `${count.recent} already up to date`,
      count.failed > 0 && `${count.failed} failed`,
    ].filter(Boolean);
    setResult({ message: parts.join(" · "), error });
    if (count.synced > 0) start("early");
  }

  const current = progress && progress.boards[progress.index];
  return (
    <div className="mt-3 text-sm">
      {waiting.length > 0 && (
        <p className="mb-3 text-neutral-600">
          {waiting.length === 1 ? "1 company hasn't" : `${waiting.length} companies haven't`} been
          synced yet. Postings arrive with the next scheduled sync, or you can get them now.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {waiting.length > 0 && (
          <button
            type="button"
            onClick={() => void sync(waiting)}
            disabled={Boolean(progress) || readOnly}
            className="rounded-lg bg-accent px-3 py-1.5 font-medium text-white hover:bg-accent-dark disabled:opacity-60"
          >
            Get postings now ({waiting.length})
          </button>
        )}
        <button
          type="button"
          onClick={() => void sync(all)}
          disabled={Boolean(progress) || all.length === 0 || readOnly}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-neutral-900 hover:bg-neutral-100 disabled:opacity-60"
        >
          Sync all boards
        </button>
      </div>
      {progress?.index === 0 && <WakingNote />}
      <div aria-live="polite" className="mt-2 empty:mt-0">
        {current && (
          <p className="text-neutral-600">
            Syncing {progress.index + 1} of {progress.boards.length}: {current.company}…
          </p>
        )}
        {!current && result.message && <p className="text-neutral-600">{result.message}</p>}
        {!current && result.error && <p className="text-red-700">{result.error}</p>}
      </div>
    </div>
  );
}
