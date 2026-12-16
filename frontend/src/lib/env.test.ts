import { expect, test } from "vitest";

import { productionProblems } from "./env";

const SECRET = "0123456789abcdef";
const VERCEL = {
  VERCEL: "1",
  DATABASE_URL: "postgresql://u:db-password@ep-x-pooler.neon.tech/app?sslmode=require",
  BACKEND_URL: "https://api.example.com",
  AUTH_SECRET: `${SECRET}${SECRET}-auth`,
  INTERNAL_JWT_SECRET: `${SECRET}${SECRET}-jwt`,
  CRON_SECRET: `${SECRET}${SECRET}-cron`,
};

test("accepts complete settings, with or without the optional secret", () => {
  expect(productionProblems(VERCEL)).toEqual([]);
  expect(productionProblems({ ...VERCEL, CRON_SECRET: "" })).toEqual([]);
});

test.each([
  ["AUTH_SECRET", undefined],
  ["AUTH_SECRET", "short-secret"],
  ["AUTH_SECRET", "change-me-".repeat(5)],
  ["INTERNAL_JWT_SECRET", ""],
  ["INTERNAL_JWT_SECRET", "x".repeat(64)],
  ["INTERNAL_JWT_SECRET", VERCEL.AUTH_SECRET],
  ["CRON_SECRET", "short-secret"],
  ["CRON_SECRET", VERCEL.INTERNAL_JWT_SECRET],
  ["DATABASE_URL", undefined],
  ["DATABASE_URL", "postgresql://localhost/app"],
  ["DATABASE_URL", "postgresql://u:db-password@db.example.com/app?sslmode=disable"],
  ["BACKEND_URL", undefined],
  ["BACKEND_URL", "http://api.example.com"],
  ["BACKEND_URL", "http://localhost:8000"],
  ["BACKEND_URL", "api.example.com"],
])("refuses %s = %j, naming only the setting", (name, value) => {
  const problems = productionProblems({ ...VERCEL, [name]: value });
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatch(new RegExp(`^${name} `));
  for (const secret of ["db-password", "short-secret", SECRET, "change-me"]) {
    expect(problems[0]).not.toContain(secret);
  }
});

test("a production build may use local servers, but not on Vercel", () => {
  const local = {
    ...VERCEL,
    VERCEL: undefined,
    DATABASE_URL: "postgresql://localhost/app",
    BACKEND_URL: "http://localhost:8000",
  };
  expect(productionProblems(local)).toEqual([]);
  expect(productionProblems({ ...local, VERCEL: "1" })).toHaveLength(2);
});
