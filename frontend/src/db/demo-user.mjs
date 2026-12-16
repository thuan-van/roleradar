// Shared by scripts/seed.mjs and the app, so the app can recognize the demo account.

import { createHash } from "node:crypto";

/**
 * Always the same for the same item, so links to demo pages and the login survive a reset.
 *
 * @param {string} kind
 * @param {string} key
 */
export function demoId(kind, key) {
  const hex = createHash("sha256").update(`roleradar-demo:${kind}:${key}`).digest("hex");
  // Shaped like a random UUID (version 4), which is what the app expects.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export const DEMO_USER_ID = demoId("user", "demo");
