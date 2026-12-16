import { expect, test } from "vitest";

import { chooseTarget, LOCAL_PASSWORD } from "../../scripts/seed/target.mjs";

const REMOTE_HOST = "ep-x-pooler.us-east-1.aws.neon.tech";
const REMOTE = `postgresql://u:hunter2@${REMOTE_HOST}/app?sslmode=require`;
const ALLOW = `--allow-remote=${REMOTE_HOST}`;

function refusal(...args: Parameters<typeof chooseTarget>): string {
  try {
    chooseTarget(...args);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("It wasn't refused");
}

test.each([
  "postgresql://u@localhost:5432/app",
  "postgresql://u@127.0.0.1/app",
  "postgresql://u@[::1]/app",
  "postgresql:///app",
])("%s is on this machine, so it gets the password from the README", (url) => {
  expect(chooseTarget(url).password).toBe(LOCAL_PASSWORD);
});

test.each([
  [[]],
  [["--allow-remote="]],
  [["--allow-remote=neon.tech"]],
  [["--allow-remote=localhost"]],
])("another machine is refused with %j", (args) => {
  const message = refusal(REMOTE, args);
  expect(message).toContain(REMOTE_HOST);
  expect(message).toContain("Nothing was changed");
  expect(message).not.toContain("hunter2");
});

test("naming the host allows it, encrypted and with a new random password each time", () => {
  const first = chooseTarget(REMOTE, [ALLOW]);
  expect(first).toMatchObject({ hostname: REMOTE_HOST, options: { ssl: "verify-full" } });
  expect(first.password).toMatch(/^[\w-]{20}$/);
  expect(chooseTarget(REMOTE, [ALLOW]).password).not.toBe(first.password);
});

test("several hosts in one URL don't count as this machine", () => {
  expect(() => chooseTarget("postgresql://u@localhost,db.example.com/app")).toThrow();
});

test("PGHOST can't send a URL without a host to another machine", () => {
  expect(refusal("postgresql:///app", [], "db.example.com")).toContain("PGHOST");
  expect(chooseTarget("postgresql:///app", [], "/tmp").password).toBe(LOCAL_PASSWORD);
  // It isn't used when the URL has a host.
  expect(chooseTarget("postgresql://u@localhost/app", [], "db.example.com").hostname).toBe("localhost");
});

test("mistakes on the command line are refused", () => {
  const local = "postgresql://u@localhost/app";
  expect(refusal(local, ["--force"])).toContain("--allow-remote=");
  expect(refusal(REMOTE, [ALLOW, ALLOW])).toContain("The only option");
  // Probably the wrong DATABASE_URL.
  expect(refusal(local, [ALLOW])).toContain("on this machine");
  expect(refusal(undefined)).toContain("DATABASE_URL is not set");
});
