import { isIP } from "node:net";

/** Callers without a usable address share one set of limits, so a bad header never avoids them. */
const UNKNOWN = "unknown";

/** The first 64 bits: one customer usually has all the addresses that share them. */
function ipv6Network(ip: string): string {
  // URL writes every form of an address the same way, for example ::ffff:1.2.3.4 in hex.
  const [head, tail] = new URL(`http://[${ip}]`).hostname.slice(1, -1).split("::");
  const start = head ? head.split(":") : [];
  const end = tail ? tail.split(":") : [];
  const groups = [...start, ...Array(8 - start.length - end.length).fill("0"), ...end];

  if (groups.slice(0, 5).every((group) => group === "0") && groups[5] === "ffff") {
    // An IPv4 address in IPv6 form.
    const bytes = groups.slice(6).flatMap((group) => {
      const value = parseInt(group, 16);
      return [value >> 8, value & 255];
    });
    return bytes.join(".");
  }
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/**
 * The visitor's address, for rate limits. Anyone can send x-forwarded-for or x-real-ip, so a
 * header counts only if the server in front of us is known to set it: Vercel overwrites both, and
 * elsewhere TRUSTED_IP_HEADER names the one to use.
 */
export function clientIp(
  headers: Pick<Headers, "get">,
  env: Record<string, string | undefined> = process.env,
): string {
  const name = env.VERCEL ? "x-real-ip" : env.TRUSTED_IP_HEADER?.trim();
  if (!name) return UNKNOWN;
  // In a list, only the last address was added by our own proxy.
  const ip = headers.get(name)?.split(",").at(-1)?.trim().split("%")[0] ?? "";
  const version = isIP(ip);
  if (version === 0) return UNKNOWN;
  return version === 4 ? ip : ipv6Network(ip);
}
