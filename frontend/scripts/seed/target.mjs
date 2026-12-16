// Decides which database `pnpm db:seed` may write to, and the demo account's password there.

import { randomBytes } from "node:crypto";

import { isLocalHost, parseDatabaseUrl } from "../../src/db/connection.mjs";

/** In the README, so it's only for databases on this machine. */
export const LOCAL_PASSWORD = "roleradar-demo";

const FLAG = "--allow-remote=";

/**
 * A database on another machine is refused unless the command names its host. The messages never
 * contain the URL, which holds a password.
 *
 * @param {string | undefined} databaseUrl
 * @param {string[]} args the command line, without `node` and the script
 * @param {string | undefined} pgHost PGHOST, which postgres.js uses if the URL has no host
 */
export function chooseTarget(databaseUrl, args = [], pgHost = undefined) {
  const unknown = args.find((arg) => !arg.startsWith(FLAG));
  if (unknown !== undefined || args.length > 1) {
    throw new Error(`The only option is ${FLAG}<host name>.`);
  }
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not set. Copy frontend/.env.example to .env.local.");
  }
  const { url, hostname, options } = parseDatabaseUrl(databaseUrl);
  // A path means a socket on this machine.
  if (!hostname && pgHost && !isLocalHost(pgHost) && !pgHost.startsWith("/")) {
    throw new Error("DATABASE_URL has no host, and PGHOST names another machine. Nothing was changed.");
  }

  const allowed = args[0]?.slice(FLAG.length);
  if (isLocalHost(hostname)) {
    if (allowed !== undefined) {
      throw new Error(`${FLAG}… was given, but DATABASE_URL is on this machine. Nothing was changed.`);
    }
    return { url, hostname, options, password: LOCAL_PASSWORD };
  }
  if (allowed !== hostname) {
    throw new Error(
      `The database is on another machine: ${hostname}. Nothing was changed. ` +
        `If you really want demo data there, run: pnpm db:seed ${FLAG}${hostname}`,
    );
  }
  return { url, hostname, options, password: randomBytes(15).toString("base64url") };
}
