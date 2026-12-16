/** Demo companies use `.example` addresses, which never lead anywhere. See DECISIONS.md, ADR-015. */
export function isDemoUrl(url: string): boolean {
  return URL.canParse(url) && new URL(url).hostname.endsWith(".example");
}
