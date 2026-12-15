import "server-only";

import { SignJWT } from "jose";

// Verified by backend/app/security.py; keep the constants in sync.
const ALGORITHM = "HS256";
const ISSUER = "roleradar-web";
const AUDIENCE = "roleradar-api";
const CRON_AUDIENCE = "roleradar-api-cron";
const LIFETIME_SECONDS = 60;
const MIN_SECRET_LENGTH = 32;

function sign(subject: string, audience: string, secret: string | undefined): Promise<string> {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`INTERNAL_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT()
    .setProtectedHeader({ alg: ALGORITHM, typ: "JWT" })
    .setSubject(subject)
    .setIssuer(ISSUER)
    .setAudience(audience)
    .setIssuedAt(now)
    .setExpirationTime(now + LIFETIME_SECONDS)
    .sign(new TextEncoder().encode(secret));
}

/** Short-lived token telling FastAPI which user one request is for. */
export const signInternalToken = (userId: string, secret = process.env.INTERNAL_JWT_SECRET) =>
  sign(userId, AUDIENCE, secret);

/** Short-lived token for a scheduled run. FastAPI accepts it only on routes that cost nothing. */
export const signCronToken = (secret = process.env.INTERNAL_JWT_SECRET) =>
  sign("cron", CRON_AUDIENCE, secret);
