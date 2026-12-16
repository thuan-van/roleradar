import { execFile } from "node:child_process";
import { createServer, type RequestListener } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { CRON_SECRET } from "./env";
import { test } from "./test";

const APP_URL = "http://localhost:3200";
const BACKEND_URL = "http://localhost:8200";

async function smoke(env: Record<string, string>, ...args: string[]) {
  try {
    const { stdout } = await promisify(execFile)("node", ["../scripts/smoke-prod.mjs", ...args], {
      env: { NODE_ENV: "production", PATH: process.env.PATH, SMOKE_WAKE_SECONDS: "1", ...env },
    });
    return { ok: true, output: stdout };
  } catch (error) {
    const { stdout, stderr } = error as { stdout: string; stderr: string };
    return { ok: false, output: stdout + stderr };
  }
}

async function withServer<T>(reply: RequestListener, body: (url: string) => Promise<T>) {
  const server = createServer(reply);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await body(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

test("passes against a working app, with a real scheduled run", async () => {
  const { ok, output } = await smoke({ APP_URL, CRON_SECRET }, "--run-cron");
  expect(output).toContain("Everything passed.");
  expect(output).toContain("boards synced");
  expect(output).not.toContain(CRON_SECRET);
  expect(ok).toBe(true);
});

test("checks the backend too, and notices one that isn't in production mode", async () => {
  // The test backend runs in development mode, so only that check may fail.
  const { ok, output } = await smoke({ APP_URL, BACKEND_URL });
  expect(output).toContain("ok  The backend refuses a call without a token");
  expect(output).toContain("FAIL  The backend runs in production mode");
  expect(output).toContain("1 of 9 checks failed.");
  expect(ok).toBe(false);
});

test("a wrong secret fails the run and isn't printed", async () => {
  const wrong = "a-wrong-secret-that-must-not-be-printed";
  const { ok, output } = await smoke({ APP_URL, CRON_SECRET: wrong }, "--run-cron");
  expect(output).toContain("CRON_SECRET differs from the app's");
  expect(output).not.toContain(wrong);
  expect(ok).toBe(false);
});

test("an app that protects nothing fails every check that matters", async () => {
  await withServer(
    (_, res) => res.end("{}"),
    async (url) => {
      const { ok, output } = await smoke({ APP_URL: url, BACKEND_URL: url });
      // All but one: something does load at /login.
      expect(output).toContain("8 of 9 checks failed.");
      expect(ok).toBe(false);
    },
  );
});

test("the secret is never sent on to another address", async () => {
  const leaked: (string | undefined)[] = [];
  await withServer(
    (req, res) => {
      leaked.push(req.headers.authorization);
      res.end("{}");
    },
    (elsewhere) =>
      withServer(
        (_, res) => res.writeHead(307, { Location: elsewhere }).end(),
        async (url) => {
          expect((await smoke({ APP_URL: url, CRON_SECRET }, "--run-cron")).ok).toBe(false);
        },
      ),
  );
  expect(leaked).toEqual([]);
});

test("refuses to send anything over plain http", async () => {
  const { ok, output } = await smoke({ APP_URL: "http://app.example.com" });
  expect(output).toContain("must start with https://");
  expect(ok).toBe(false);
});
