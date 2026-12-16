import { isLocalHost, parseDatabaseUrl } from "@/db/connection.mjs";

/*
 * Checks the settings of a production server when it starts (see src/instrumentation.ts), so a
 * mistake stops it at once instead of weakening it. Values never appear in the messages, which
 * end up in logs.
 */

type Env = Record<string, string | undefined>;

const MIN_LENGTH = 32;
/** Random hex or base64 has more than this. "change-me-change-me-…" and "xxxx…" don't. */
const MIN_VARIETY = 10;

const REQUIRED_SECRETS = ["AUTH_SECRET", "INTERNAL_JWT_SECRET"];
// While it's missing, the endpoint it protects refuses everyone. See lib/auth/cron-secret.ts.
const OPTIONAL_SECRETS = ["CRON_SECRET"];

function secretProblem(value: string): string | null {
  if (value.length < MIN_LENGTH) return `must be at least ${MIN_LENGTH} characters`;
  if (new Set(value).size < MIN_VARIETY) return "is too repetitive";
  return null;
}

function backendProblem(value: string | undefined, mayBeLocal: boolean): string | null {
  if (!value) return "is missing";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "is not a valid URL";
  }
  if (isLocalHost(url.hostname)) return mayBeLocal ? null : "must not be localhost";
  return url.protocol === "https:" ? null : "must start with https://";
}

function databaseProblem(value: string | undefined, mayBeLocal: boolean): string | null {
  if (!value) return "is missing";
  try {
    const { hostname } = parseDatabaseUrl(value);
    return isLocalHost(hostname) && !mayBeLocal ? "must not be localhost" : null;
  } catch (error) {
    return `is wrong. ${error instanceof Error ? error.message : ""}`;
  }
}

/** What's wrong with the settings of a production server. Empty when it may start. */
export function productionProblems(env: Env): string[] {
  // `pnpm start` and the end-to-end tests use local servers. On Vercel that can't be right.
  const mayBeLocal = !env.VERCEL;
  const problems: [name: string, problem: string | null][] = [
    ["DATABASE_URL", databaseProblem(env.DATABASE_URL, mayBeLocal)],
    ["BACKEND_URL", backendProblem(env.BACKEND_URL, mayBeLocal)],
    ...REQUIRED_SECRETS.map((name): [string, string | null] => [
      name,
      env[name] ? secretProblem(env[name]) : "is missing",
    ]),
    ...OPTIONAL_SECRETS.map((name): [string, string | null] => [
      name,
      env[name] ? secretProblem(env[name]) : null,
    ]),
  ];

  const names = [...REQUIRED_SECRETS, ...OPTIONAL_SECRETS].filter((name) => env[name]);
  for (const [index, name] of names.entries()) {
    const twin = names.slice(0, index).find((other) => env[other] === env[name]);
    if (twin) problems.push([name, `must be different from ${twin}`]);
  }
  return problems.flatMap(([name, problem]) => (problem ? [`${name} ${problem}`] : []));
}
