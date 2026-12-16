import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@/server/current-user", () => ({ requireUser: async () => ({ id: "user-1" }) }));

let server: Server;
let requests: string[];
let reply: RequestListener;
// Fresh for each test, because the module remembers when FastAPI last answered.
let client: typeof import("./backend-client");

const awake: RequestListener = (_, res) => res.end('{"status":"ok"}');

beforeEach(async () => {
  requests = [];
  reply = awake;
  server = createServer((req, res) => {
    requests.push(req.url ?? "");
    reply(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("BACKEND_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("INTERNAL_JWT_SECRET", "test-secret-that-is-long-enough-for-hs256");
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  client = await import("./backend-client");
});

afterEach(() => {
  server.closeAllConnections();
  server.close();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test("keeps asking while the server wakes up", async () => {
  reply = (req, res) => {
    if (requests.length === 1) res.writeHead(502).end();
    // What Render shows while a service starts.
    else if (requests.length === 2) res.end("<html>Starting…</html>");
    else awake(req, res);
  };
  expect(await client.wakeBackend(10_000)).toBe(true);
  expect(requests).toEqual(["/livez", "/livez", "/livez"]);
});

test("asks once for callers at the same time, and not again while it's awake", async () => {
  const both = await Promise.all([client.wakeBackend(5_000), client.wakeBackend(5_000)]);
  expect(both).toEqual([true, true]);
  expect(await client.wakeBackend(5_000)).toBe(true);
  expect(requests).toEqual(["/livez"]);
});

test("gives up in the end, and at once for a local server", async () => {
  reply = (_, res) => res.writeHead(503).end();
  expect(await client.wakeBackend(1_500)).toBe(false);
  expect(requests.length).toBeGreaterThan(1);

  requests = [];
  expect(await client.wakeBackend()).toBe(false);
  expect(requests).toEqual(["/livez"]);
});

test("never repeats a real request, and checks again after one fails", async () => {
  await client.wakeBackend(5_000);
  reply = (req) => req.socket.destroy();
  await expect(client.backendFetch("/api/v1/suggestions", { method: "POST" })).rejects.toThrow();
  expect(requests).toEqual(["/livez", "/api/v1/suggestions"]);

  reply = awake;
  expect(await client.wakeBackend(5_000)).toBe(true);
  expect(requests).toHaveLength(3);
});
