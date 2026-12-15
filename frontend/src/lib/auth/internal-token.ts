import "server-only";

import { SignJWT } from "jose";

// Verified by backend/app/security.py; keep the constants in sync.
const ALGORITHM = "HS256";
const ISSUER = "roleradar-web";
const AUDIENCE = "roleradar-api";
const LIFETIME_SECONDS = 60;
const MIN_SECRET_LENGTH = 32;

/** Short-lived token telling FastAPI which user one request is for. */
export function signInternalToken(
  userId: string,
  secret = process.env.INTERNAL_JWT_SECRET,
): Promise<string> {
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`INTERNAL_JWT_SECRET must be at least ${MIN_SECRET_LENGTH} characters.`);
  }
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT()
    .setProtectedHeader({ alg: ALGORITHM, typ: "JWT" })
    .setSubject(userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(now)
    .setExpirationTime(now + LIFETIME_SECONDS)
    .sign(new TextEncoder().encode(secret));
}
