import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";

const MIN_SECRET_LENGTH = 32;

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Checks the Authorization header of a scheduled run. Without a strong enough CRON_SECRET nobody
 * gets in, in development too, so a forgotten setting can't leave the endpoint open.
 */
export function checkCronSecret(
  authorization: string | null,
  secret = process.env.CRON_SECRET,
): "ok" | "unauthorized" | "not_configured" {
  if (!secret || secret.length < MIN_SECRET_LENGTH) return "not_configured";
  const given = /^Bearer (.+)$/i.exec(authorization ?? "")?.[1];
  // Hashes have equal lengths, so the comparison takes the same time for any input.
  return given && timingSafeEqual(digest(given), digest(secret)) ? "ok" : "unauthorized";
}
