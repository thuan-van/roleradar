import type { Metadata } from "next";
import Link from "next/link";

import { SOURCE_LABELS } from "@/lib/boards/input";
import { PRESETS } from "@/lib/boards/presets";
import { boardErrorMessage, MAX_TRACKED_BOARDS } from "@/lib/boards/result";
import { isAwaitingSync, listTrackedBoards } from "@/server/boards";
import { requireUser } from "@/server/current-user";

import { LocalTime } from "../../local-time";
import { AddBoards } from "./add-boards";
import { BoardActions } from "./board-actions";
import { SyncAll } from "./sync-all";

/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

export const metadata: Metadata = { title: "Companies · RoleRadar" };

const CARD = "mt-6 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm";

export default async function BoardsPage() {
  const user = await requireUser();
  const boards = await listTrackedBoards(user.id);
  const followed = new Set(boards.map(({ source, token }) => `${source}/${token}`));

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <Link href="/jobs" className="text-sm text-neutral-600 hover:text-neutral-900">
        ← All jobs
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-900">Companies</h1>
      <p className="mt-1 text-sm text-neutral-600">
        Follow companies that post jobs on Greenhouse or Lever.
      </p>

      <section className={CARD}>
        <AddBoards
          presets={PRESETS.map((preset) => ({
            ...preset,
            isFollowed: followed.has(`${preset.source}/${preset.token}`),
          }))}
        />
      </section>

      <section className={CARD}>
        <h2 className="flex justify-between font-semibold text-neutral-900">
          Following
          <span className="text-sm font-normal text-neutral-500">
            {boards.length} of {MAX_TRACKED_BOARDS}
          </span>
        </h2>
        {boards.length > 0 && (
          <SyncAll
            boards={boards
              .filter(({ isPaused }) => !isPaused)
              .map((board) => ({
                id: board.id,
                company: board.company,
                isAwaitingSync: isAwaitingSync(board),
              }))}
          />
        )}
        {boards.length === 0 ? (
          <p className="mt-2 text-sm text-neutral-500">None yet</p>
        ) : (
          <ul aria-label="Followed companies" className="mt-2 divide-y divide-neutral-200">
            {boards.map((board) => (
              <li key={board.id} className="py-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="min-w-0">
                    <Link
                      href={`/jobs?board=${board.id}`}
                      className="font-medium break-words text-neutral-900 hover:underline"
                    >
                      {board.company}
                    </Link>
                    {board.isPaused && (
                      <span className="ml-2 rounded bg-neutral-200 px-1.5 py-0.5 text-xs text-neutral-700">
                        Paused
                      </span>
                    )}
                    <p className="text-sm break-words text-neutral-600">
                      {board.lastSyncedAt ? `${board.openJobs} open` : "Not synced yet"} · {SOURCE_LABELS[board.source]}/{board.token}
                    </p>
                    {board.lastSyncedAt && (
                      <p className="mt-1 text-xs text-neutral-500">
                        Synced <LocalTime iso={board.lastSyncedAt.toISOString()} />
                      </p>
                    )}
                  </div>
                  <BoardActions
                    id={board.id}
                    company={board.company}
                    isPaused={board.isPaused}
                  />
                </div>
                {board.lastError && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Last sync failed. {boardErrorMessage(board.lastError)}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
