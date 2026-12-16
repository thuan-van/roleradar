// Plain JavaScript, so scripts/migrate.mjs can use it without a build step.

const LOCAL_HOSTS = new Set(["", "localhost", "127.0.0.1", "[::1]"]);

/**
 * @param {string} hostname as in `new URL(…).hostname`
 */
export const isLocalHost = (hostname) => LOCAL_HOSTS.has(hostname);

/**
 * Turns a PostgreSQL URL, as Neon shows it, into what postgres.js needs. Connections to other
 * machines are always encrypted and the server's certificate is always checked: postgres.js
 * takes sslmode=require to mean "encrypt, but trust any certificate".
 *
 * @param {string} value
 * @returns {{ url: string, hostname: string, options: { ssl?: "verify-full" } }}
 */
export function parseDatabaseUrl(value) {
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    // Not the original error: it contains the URL, password included.
    throw new Error("The database URL is not a valid URL.");
  }
  if (!["postgresql:", "postgres:"].includes(url.protocol)) {
    throw new Error("The database URL must start with postgresql://.");
  }
  // For libpq. postgres.js would send it to the server, which refuses the connection.
  url.searchParams.delete("channel_binding");

  if (isLocalHost(url.hostname)) return { url: url.href, hostname: url.hostname, options: {} };

  if ([url.searchParams.get("sslmode"), url.searchParams.get("ssl")].includes("disable")) {
    throw new Error("The database URL must not turn encryption off.");
  }
  for (const name of ["sslmode", "ssl", "sslrootcert"]) url.searchParams.delete(name);
  return { url: url.href, hostname: url.hostname, options: { ssl: "verify-full" } };
}
