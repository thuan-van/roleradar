"use client";

import { useSyncExternalStore } from "react";

const noSubscription = () => () => {};

/** A timestamp in the viewer's time zone. The server doesn't know it, so it renders UTC first. */
export function LocalTime({ iso }: { iso: string }) {
  const format = (timeZone?: string) =>
    new Date(iso).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone });
  const text = useSyncExternalStore(
    noSubscription,
    () => format(),
    () => `${format("UTC")} UTC`,
  );
  return <time dateTime={iso}>{text}</time>;
}
