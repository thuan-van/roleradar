#!/usr/bin/env node
// Checks a deployed RoleRadar from the outside. Needs Node.js 22+ and nothing else.
//
//   APP_URL=https://… node scripts/smoke-prod.mjs
//   APP_URL=https://… BACKEND_URL=https://… node scripts/smoke-prod.mjs
//   APP_URL=https://… CRON_SECRET=… node scripts/smoke-prod.mjs --run-cron
//
// It only reads, except with --run-cron, which does one real scheduled run: it syncs boards,
// scores postings and deletes expired ones. Secrets come from the environment, not arguments,
// so they don't show in the process list, and are never printed.

import { parseArgs } from "node:util";

const REQUEST_MS = 30_000;
/** Longer than the endpoint's maxDuration. */
const CRON_MS = 90_000;
/** FastAPI sleeps when idle on Render's free plan, and takes about a minute to wake. */
const WAKE_MS = Number(process.env.SMOKE_WAKE_SECONDS || 150) * 1000;
const RETRY_MS = 5_000;

const CRON_PATH = "/api/internal/cron/sync-boards";

class Failure extends Error {}

function check(condition, message) {
  if (!condition) throw new Failure(message);
}

function readUrl(name) {
  const value = process.env[name]?.trim();
  if (!value) return null;
  check(URL.canParse(value), `${name} is not a valid URL.`);
  const url = new URL(value);
  const isLocal = ["localhost", "127.0.0.1"].includes(url.hostname);
  check(
    url.protocol === "https:" || (url.protocol === "http:" && isLocal),
    `${name} must start with https://.`,
  );
  check(!url.username && !url.password, `${name} must not contain a user name or password.`);
  return url.origin;
}

async function request(url, { timeout = REQUEST_MS, ...init } = {}) {
  try {
    // Redirects are reported, not followed, so a secret never travels to another address.
    return await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(timeout), ...init });
  } catch (error) {
    throw new Failure(
      error.name === "TimeoutError"
        ? `No answer within ${timeout / 1000} seconds.`
        : `Could not connect (${error.cause?.code ?? error.name}).`,
    );
  }
}

const readJson = (response) => response.json().catch(() => null);

async function expectStatus(url, status, init) {
  const response = await request(url, init);
  check(response.status === status, `Expected HTTP ${status}, got ${response.status}.`);
  return response;
}

/** Repeats a check until it passes or the server has had time to wake. */
async function untilAwake(attempt) {
  const end = Date.now() + WAKE_MS;
  for (;;) {
    try {
      return await attempt();
    } catch (error) {
      if (!(error instanceof Failure) || Date.now() + RETRY_MS > end) throw error;
      console.log(`  …   ${error.message} Trying again, in case the server is waking up.`);
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
}

function appChecks(app) {
  const cron = (headers) => async () => {
    const { status } = await request(app + CRON_PATH, { method: "POST", headers });
    check(status !== 503, "HTTP 503: CRON_SECRET isn't set in the app, so scheduled syncing is off.");
    check(status === 401, `Expected HTTP 401, got ${status}.`);
  };
  return [
    [
      "The app, database and backend are healthy",
      () =>
        untilAwake(async () => {
          const response = await request(`${app}/api/health`);
          const services = (await readJson(response))?.services;
          check(services, `HTTP ${response.status} without a health report.`);
          const unhealthy = Object.entries(services).filter(([, { status }]) => status !== "ok");
          check(
            response.status === 200 && unhealthy.length === 0,
            `HTTP ${response.status}. ${unhealthy
              .map(([name, { status, error }]) => `${name}: ${status}${error ? ` (${error})` : ""}`)
              .join(", ")}.`,
          );
        }),
    ],
    [
      "/jobs sends visitors to /login",
      async () => {
        const response = await request(`${app}/jobs`);
        const location = response.headers.get("location");
        check(
          [302, 303, 307, 308].includes(response.status) && location,
          `Expected a redirect, got HTTP ${response.status}.`,
        );
        const target = new URL(location, app);
        check(
          target.origin === app && target.pathname === "/login",
          `It redirects to ${target.origin}${target.pathname}.`,
        );
      },
    ],
    ["The login page loads", () => expectStatus(`${app}/login`, 200)],
    ["The scheduled sync refuses a call without the secret", cron({})],
    [
      "The scheduled sync refuses a wrong secret",
      cron({ Authorization: "Bearer not-the-secret-just-a-smoke-test" }),
    ],
  ];
}

function backendChecks(backend) {
  return [
    [
      "The backend is awake",
      () =>
        untilAwake(async () => {
          // Render may answer with a page of its own while the service starts.
          const body = await readJson(await expectStatus(`${backend}/livez`, 200));
          check(body?.status === "ok", "Something answered, but not the backend.");
        }),
    ],
    [
      "The backend reaches its database",
      async () => {
        const response = await request(`${backend}/health`);
        const database = (await readJson(response))?.database;
        check(
          response.status === 200 && database === "ok",
          `HTTP ${response.status}, database: ${database ?? "unknown"}.`,
        );
      },
    ],
    ["The backend refuses a call without a token", () => expectStatus(`${backend}/api/v1/me`, 401)],
    [
      "The backend runs in production mode (no /docs)",
      () => expectStatus(`${backend}/docs`, 404),
    ],
  ];
}

function cronRun(app, secret) {
  return [
    "One scheduled run works",
    async () => {
      const response = await request(app + CRON_PATH, {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}` },
        timeout: CRON_MS,
      });
      check(response.status !== 401, "HTTP 401: CRON_SECRET differs from the app's.");
      check(response.status !== 409, "HTTP 409: another run is in progress. Try again later.");
      const result = await readJson(response);
      check(response.status === 200 && result?.status === "ok", `HTTP ${response.status}.`);
      const { boards, postings, more } = result;
      console.log(
        `      boards synced ${boards.synced}, failed ${boards.failed} · postings scored ` +
          `${postings.scored}, deleted ${postings.deleted} · more to do: ${more ? "yes" : "no"}`,
      );
    },
  ];
}

async function main() {
  const { values } = parseArgs({ options: { "run-cron": { type: "boolean", default: false } } });
  const app = readUrl("APP_URL");
  check(app, "Set APP_URL to the app's address, such as https://example.vercel.app.");
  const backend = readUrl("BACKEND_URL");
  const secret = process.env.CRON_SECRET;
  check(!values["run-cron"] || secret, "--run-cron needs CRON_SECRET.");

  const checks = [
    ...appChecks(app),
    ...(backend ? backendChecks(backend) : []),
    ...(values["run-cron"] ? [cronRun(app, secret)] : []),
  ];
  console.log(`Checking ${app}${backend ? ` and ${backend}` : ""}`);
  let failed = 0;
  for (const [name, run] of checks) {
    const started = performance.now();
    try {
      await run();
      console.log(`  ok  ${name} (${Math.round(performance.now() - started)} ms)`);
    } catch (error) {
      if (!(error instanceof Failure)) throw error;
      failed += 1;
      console.log(`FAIL  ${name}\n      ${error.message}`);
    }
  }
  console.log(failed ? `${failed} of ${checks.length} checks failed.` : "Everything passed.");
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
