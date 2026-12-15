import { expect, test } from "vitest";

import { hashPassword, verifyPassword } from "./password";

test("accepts the right password and rejects a wrong one", async () => {
  const hash = await hashPassword("correct horse");

  expect(hash).toMatch(/^\$2[aby]\$12\$/);
  expect(await verifyPassword("correct horse", hash)).toBe(true);
  expect(await verifyPassword("wrong horse", hash)).toBe(false);
});

test.each([null, undefined])("never accepts a password when the hash is %s", async (hash) => {
  expect(await verifyPassword("anything", hash)).toBe(false);
});
