import { expect, test } from "vitest";

import { credentialsSchema } from "./validation";

const valid = { email: "a@example.com", password: "12345678" };

test("normalizes email but leaves the password untouched", () => {
  expect(credentialsSchema.parse({ email: "  Ada@Example.COM ", password: " Pass word " })).toEqual({
    email: "ada@example.com",
    password: " Pass word ",
  });
});

test.each([
  ["invalid email", { ...valid, email: "nope" }],
  ["empty email", { ...valid, email: "" }],
  ["7-character password", { ...valid, password: "1234567" }],
  ["73-byte password", { ...valid, password: "a".repeat(73) }],
  ["password over 72 bytes but under 72 characters", { ...valid, password: "é".repeat(37) }],
])("rejects %s", (_name, input) => {
  expect(credentialsSchema.safeParse(input).success).toBe(false);
});

test("accepts a password of exactly 72 bytes", () => {
  expect(credentialsSchema.safeParse({ ...valid, password: "a".repeat(72) }).success).toBe(true);
});
