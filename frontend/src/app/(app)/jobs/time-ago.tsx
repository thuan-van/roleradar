import { timeAgo } from "@/lib/time-ago";

/** How long ago, with the date for anyone who hovers. */
export function TimeAgo({ date }: { date: Date }) {
  const iso = date.toISOString();
  return (
    <time dateTime={iso} title={iso.slice(0, 10)}>
      {timeAgo(date)}
    </time>
  );
}
