/** YYYY-MM-DD in the runtime's own time zone. Call it in the browser to get the user's date. */
export function toLocalDate(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** YYYY-MM-DD in UTC: the fallback when the browser didn't send its date. */
export function toUtcDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}
