const DAY_MS = 24 * 60 * 60 * 1000;

const days = (count: number) => (count === 1 ? "1 day" : `${count} days`);

/** Whole days since a moment, at least 0. */
export const daysSince = (date: Date, now = Date.now()): number =>
  Math.max(0, Math.floor((now - date.getTime()) / DAY_MS));

/** "today", "3 days ago" or "4 months ago". It needs no time zone, so a server can render it. */
export function timeAgo(date: Date, now = Date.now()): string {
  const count = daysSince(date, now);
  if (count === 0) return "today";
  if (count < 60) return `${days(count)} ago`;
  return `${Math.floor(count / 30)} months ago`;
}
