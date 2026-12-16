/** Keep in sync with MAX_UPLOAD_BYTES in backend/app/api/resumes.py. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
export const MAX_RESUMES = 10;

const MAX_FILE_NAME_LENGTH = 255;

export const TOO_LARGE = "That file is larger than 4 MB.";
export const UNAVAILABLE = "Resume processing is unavailable. Please try again.";
// Always the longest possible wait. The windows are in src/server/rate-limit.ts.
export const TOO_MANY_UPLOADS_HOUR = "Too many uploads. Wait an hour and try again.";
export const TOO_MANY_UPLOADS_DAY =
  "You've reached the daily upload limit. Wait a day and try again.";

/** Codes returned by FastAPI (ExtractionErrorCode in backend/app/resumes/extract.py). */
const MESSAGES = new Map([
  ["too_large", TOO_LARGE],
  ["not_pdf", "That file isn't a PDF."],
  ["unreadable", "We couldn't read that PDF. Try exporting it again."],
  ["password_protected", "That PDF is password-protected. Remove the password and try again."],
  [
    "no_text",
    "That PDF has no selectable text. It may be a scan; export it from your editor instead.",
  ],
  ["too_long", "That PDF is too long for a resume."],
]);

/** User-facing message for an error response body from the extraction endpoint. */
export function extractionErrorMessage(body: unknown): string {
  const code = (body as { detail?: { code?: unknown } } | null)?.detail?.code;
  return (typeof code === "string" && MESSAGES.get(code)) || UNAVAILABLE;
}

/** The browser chooses the file name, so it can contain anything, including a path. */
export function cleanFileName(name: string): string {
  const base = name.split(/[/\\]/).at(-1) ?? "";
  // Control characters, invisible formatting (which can reorder text) and broken surrogates.
  const visible = base.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "").trim();
  // Array.from splits by character, so the cut can't leave half an emoji behind.
  return Array.from(visible).slice(0, MAX_FILE_NAME_LENGTH).join("") || "resume.pdf";
}
