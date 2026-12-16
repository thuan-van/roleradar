import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { DEMO_USER_ID } from "@/db/demo-user.mjs";
import { isReadOnly, READ_ONLY } from "@/lib/demo";

import * as applicationActions from "./application-actions";
import * as boardActions from "./board-actions";
import { getCurrentUser, requireEditor } from "./current-user";
import * as jobActions from "./job-actions";
import * as matchActions from "./match-actions";
import * as resumeActions from "./resume-actions";
import * as suggestionActions from "./suggestion-actions";

/*
 * The public demo account is shared by strangers, so no action may let it change anything. This
 * calls every action there is, so a new one that forgets requireEditor() fails here.
 */

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`redirected to ${url}`);
  },
}));
vi.mock("@/auth", () => ({ auth: async () => ({ user: { id: DEMO_USER_ID } }) }));
vi.mock("@/db", async (original) => ({
  ...(await original<typeof import("@/db")>()),
  // Only the lookup of the user works. Anything else would throw.
  getDb: () => ({
    select: () => ({
      from: () => ({ where: () => ({ limit: async () => [{ id: DEMO_USER_ID, name: null, email: null }] }) }),
    }),
  }),
}));

beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(() => vi.unstubAllEnvs());

const ACTIONS = Object.entries({
  ...applicationActions,
  ...boardActions,
  ...jobActions,
  ...matchActions,
  ...resumeActions,
  ...suggestionActions,
}) as [string, (...args: unknown[]) => Promise<unknown>][];

test("every action refuses the public demo account", async () => {
  vi.stubEnv("PUBLIC_DEMO", "1");
  expect(ACTIONS.length).toBeGreaterThanOrEqual(16);
  for (const [name, action] of ACTIONS) {
    // Form actions take the state first.
    const form = new FormData();
    expect(await action(form, form), name).toEqual({ error: READ_ONLY });
  }
});

test("the demo account can be edited while it isn't public, and others always can", async () => {
  expect(await getCurrentUser()).toMatchObject({ id: DEMO_USER_ID });
  expect(await requireEditor()).toMatchObject({ id: DEMO_USER_ID });
  vi.stubEnv("PUBLIC_DEMO", "1");
  expect(isReadOnly(DEMO_USER_ID)).toBe(true);
  expect(isReadOnly("ada")).toBe(false);
});
