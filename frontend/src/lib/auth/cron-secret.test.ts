import { expect, test } from "vitest";

import { checkCronSecret } from "./cron-secret";

const SECRET = "cron-secret-that-is-long-enough-to-use";

test("accepts only the exact secret as a bearer token", () => {
  expect(checkCronSecret(`Bearer ${SECRET}`, SECRET)).toBe("ok");
  for (const header of [null, "", "Bearer", "Bearer ", SECRET, `Basic ${SECRET}`]) {
    expect(checkCronSecret(header, SECRET)).toBe("unauthorized");
  }
  expect(checkCronSecret(`Bearer ${SECRET}x`, SECRET)).toBe("unauthorized");
  expect(checkCronSecret(`Bearer ${SECRET.slice(0, -1)}`, SECRET)).toBe("unauthorized");
});

test.each(["", "too-short"])("lets nobody in while the secret is %j", (secret) => {
  expect(checkCronSecret(`Bearer ${secret}`, secret)).toBe("not_configured");
  expect(checkCronSecret(null, secret)).toBe("not_configured");
});
