import "server-only";

import bcrypt from "bcryptjs";

const COST = 12;

// Hash of a discarded random value. Compared against when there is no real hash, so a login
// for an unknown email takes as long as one for a known email. Must use the same cost.
const DUMMY_HASH = "$2b$12$wIelAZbyfJmG/WL/MpejWe3bmVX1SB9xrVRpIi3Okk/UvUiQyno1W";

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, COST);
}

/** False when `hash` is missing (unknown email or OAuth-only user), in the same time as a mismatch. */
export async function verifyPassword(
  password: string,
  hash: string | null | undefined,
): Promise<boolean> {
  const matches = await bcrypt.compare(password, hash ?? DUMMY_HASH);
  return Boolean(hash) && matches;
}
