import { DEMO_USER_ID } from "@/db/demo-user.mjs";

/*
 * The public demo: with PUBLIC_DEMO=1, anyone can open the account made by `pnpm db:seed` without a
 * password, and nobody can change it. Off by default. See DECISIONS.md, ADR-018.
 */

export const READ_ONLY = "This demo is read-only. Sign up to try this with your own account.";

export const isPublicDemo = () => process.env.PUBLIC_DEMO === "1";

/** True for the demo account while it's public, however the visitor logged in. */
export const isReadOnly = (userId: string) => isPublicDemo() && userId === DEMO_USER_ID;
