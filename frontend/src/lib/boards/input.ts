import type { JobSource } from "@/db/schema";

/** A board, as Greenhouse or Lever knows it. Never holds a URL: FastAPI builds that itself. */
export type BoardRef = { source: JobSource; token: string };

export const SOURCE_LABELS: Record<JobSource, string> = { greenhouse: "Greenhouse", lever: "Lever" };

/** Keep in sync with TOKEN_PATTERN in backend/app/boards/client.py and the CHECK in schema.ts. */
export const TOKEN_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;

export const EMPTY = "Enter a board name or careers page link.";
export const CHOOSE_SOURCE = "Choose Greenhouse or Lever.";
export const BAD_TOKEN = "Board names use only letters, numbers, hyphens and underscores.";
export const BAD_LINK =
  "That isn't a Greenhouse or Lever board link. Try one like https://jobs.lever.co/company.";
export const EU_LINK = "Greenhouse and Lever's EU boards aren't supported yet.";

const EU_HOSTS = ["boards.eu.greenhouse.io", "job-boards.eu.greenhouse.io", "jobs.eu.lever.co"];

/** The board named by a careers URL, or null. Hosts are compared whole, never by their ending. */
function fromUrl({ hostname, pathname, searchParams }: URL): BoardRef | null {
  const parts = pathname.split("/").filter(Boolean);
  const board = (source: JobSource, token: string | null | undefined) =>
    token ? { source, token } : null;

  switch (hostname) {
    case "boards.greenhouse.io":
    case "job-boards.greenhouse.io":
      return board("greenhouse", parts[0] === "embed" ? searchParams.get("for") : parts[0]);
    case "boards-api.greenhouse.io":
      return parts[0] === "v1" && parts[1] === "boards" ? board("greenhouse", parts[2]) : null;
    case "jobs.lever.co":
      return board("lever", parts[0]);
    case "api.lever.co":
      return parts[0] === "v0" && parts[1] === "postings" ? board("lever", parts[2]) : null;
    default:
      return null;
  }
}

/** Reads a board name or careers URL. `source` is needed only for a name: a URL says which. */
export function parseBoard(input: unknown, source: unknown): BoardRef | { error: string } {
  const text = typeof input === "string" ? input.trim() : "";
  if (!text) return { error: EMPTY };

  let ref: BoardRef | null;
  if (/[/.:]/.test(text)) {
    let url: URL;
    try {
      // People often copy a link without its https://.
      url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    } catch {
      return { error: BAD_LINK };
    }
    if (EU_HOSTS.includes(url.hostname)) return { error: EU_LINK };
    const plain = url.protocol === "https:" && !url.port && !url.username && !url.password;
    ref = plain ? fromUrl(url) : null;
    if (!ref) return { error: BAD_LINK };
  } else {
    if (source !== "greenhouse" && source !== "lever") return { error: CHOOSE_SOURCE };
    ref = { source, token: text };
  }

  if (!TOKEN_PATTERN.test(ref.token)) return { error: BAD_TOKEN };
  // Greenhouse ignores case, so "Stripe" and "stripe" must be one board. Lever doesn't.
  return ref.source === "greenhouse" ? { ...ref, token: ref.token.toLowerCase() } : ref;
}
