import { jwtVerify } from "jose";
import { expect, test } from "vitest";

import { signCronToken, signInternalToken } from "./internal-token";

const SECRET = "test-secret-that-is-long-enough-for-hs256";

test("signs a 60-second token for one user", async () => {
  const token = await signInternalToken("user-1", SECRET);
  const { payload, protectedHeader } = await jwtVerify(token, new TextEncoder().encode(SECRET));

  expect(protectedHeader.alg).toBe("HS256");
  expect(payload).toMatchObject({ sub: "user-1", iss: "roleradar-web", aud: "roleradar-api" });
  expect(payload.exp! - payload.iat!).toBe(60);
});

test.each(["", "too-short"])("refuses to sign with a weak secret (%j)", (secret) => {
  expect(() => signInternalToken("user-1", secret)).toThrow(/INTERNAL_JWT_SECRET/);
});

test("a scheduled run's token has its own audience, so it can't pass for a user's", async () => {
  const { payload } = await jwtVerify(
    await signCronToken(SECRET),
    new TextEncoder().encode(SECRET),
  );
  expect(payload).toMatchObject({ sub: "cron", iss: "roleradar-web", aud: "roleradar-api-cron" });
  expect(payload.exp! - payload.iat!).toBe(60);
});
