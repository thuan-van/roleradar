"use client";

import Link from "next/link";
import { type MouseEvent, type ReactNode, useEffect, useLayoutEffect, useSyncExternalStore } from "react";

/*
 * Opening a posting remembers which list it was opened from and how far down. Going back to that
 * list, by the link or the browser's Back button, shows the same place again.
 */

const PLACE = "roleradar:jobs-list";
const RETURNING = "roleradar:jobs-returning";

/** Null if nothing is stored, or the browser doesn't allow storage. */
function readPlace(): { url: string; y: number } | null {
  try {
    const { url, y } = JSON.parse(sessionStorage.getItem(PLACE) ?? "null") ?? {};
    const isList = typeof url === "string" && /^\/jobs(?:\?|$)/.test(url);
    return isList && Number.isFinite(y) ? { url, y } : null;
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // Not stored, so the list opens at the top.
  }
}

/** Wraps the postings. `url` is the address of the page of results being shown. */
export function RememberPlace({ url, children }: { url: string; children: ReactNode }) {
  useLayoutEffect(() => {
    let returning = false;
    try {
      returning = sessionStorage.getItem(RETURNING) !== null;
      sessionStorage.removeItem(RETURNING);
    } catch {
      return;
    }
    const place = readPlace();
    if (returning && place?.url === url) window.scrollTo(0, place.y);
    // Only when the list appears. Changing a filter isn't coming back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function remember(event: MouseEvent) {
    const link = (event.target as Element).closest("a");
    if (link?.pathname.startsWith("/jobs/")) {
      write(PLACE, JSON.stringify({ url, y: window.scrollY }));
    }
  }
  return <div onClickCapture={remember}>{children}</div>;
}

const subscribe = () => () => {};

/** Leads to the list the posting was opened from, or to the default one. */
export function BackToList() {
  const href = useSyncExternalStore(
    subscribe,
    () => readPlace()?.url ?? "/jobs",
    () => "/jobs",
  );
  useEffect(() => {
    const onPopState = () => {
      if (location.pathname === "/jobs") write(RETURNING, "1");
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  return (
    <Link
      href={href}
      scroll={false}
      onNavigate={() => write(RETURNING, "1")}
      className="text-sm text-neutral-600 hover:text-neutral-900"
    >
      ← All jobs
    </Link>
  );
}
