import "server-only";

import { sql } from "drizzle-orm";

import { getDb, isDatabaseConfigured } from "@/db";
import packageJson from "../../package.json";

/** ok: healthy · degraded: reachable but a dependency is failing · down: unreachable/failing. */
export type ServiceStatus = "ok" | "degraded" | "down";

export type ServiceHealth = {
  status: ServiceStatus;
  version?: string;
  latencyMs?: number;
  error?: string;
};

/** Has no address: /api/health and the home page are public. */
export type BackendHealth = ServiceHealth & {
  /** The backend's own view of its database, as reported by its /health. */
  database?: string;
};

export type SystemHealth = {
  status: "ok" | "degraded";
  checkedAt: string;
  services: {
    frontend: ServiceHealth;
    database: ServiceHealth;
    backend: BackendHealth;
  };
};

const TIMEOUT_MS = 2000;

export function getBackendUrl(): string {
  return (process.env.BACKEND_URL ?? "http://localhost:8000").replace(/\/+$/, "");
}

function elapsed(started: number): number {
  return Math.round(performance.now() - started);
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** PostgreSQL as seen by the Next.js server (the same pool the app's queries use). */
async function checkDatabase(): Promise<ServiceHealth> {
  if (!isDatabaseConfigured()) {
    return { status: "down", error: "DATABASE_URL not set" };
  }
  const started = performance.now();
  try {
    await withTimeout(getDb().execute(sql`select 1`), TIMEOUT_MS);
    return { status: "ok", latencyMs: elapsed(started) };
  } catch (err) {
    // Only a generic message: driver errors can include host names or credentials.
    const timedOut = err instanceof Error && err.message.startsWith("Timed out");
    return {
      status: "down",
      latencyMs: elapsed(started),
      error: timedOut ? `Timed out after ${TIMEOUT_MS}ms` : "Connection failed",
    };
  }
}

function parseBackendBody(body: unknown): { status?: string; version?: string; database?: string } {
  if (typeof body !== "object" || body === null) return {};
  const b = body as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return { status: str(b.status), version: str(b.version), database: str(b.database) };
}

async function checkBackend(baseUrl: string): Promise<BackendHealth> {
  const started = performance.now();
  try {
    const res = await fetch(`${baseUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const latencyMs = elapsed(started);
    // Read the body on 503 too: the backend reports *why* it is unhealthy.
    const body = parseBackendBody(await res.json().catch(() => null));
    const base = { latencyMs, version: body.version, database: body.database };

    if (res.ok && body.status === "ok") {
      return { ...base, status: "ok" };
    }
    if (res.status === 503 && body.status === "degraded") {
      return { ...base, status: "degraded", error: `Backend database: ${body.database ?? "unknown"}` };
    }
    return { ...base, status: "down", error: res.ok ? "Unexpected response body" : `HTTP ${res.status}` };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      status: "down",
      error: isTimeout ? `Timed out after ${TIMEOUT_MS}ms` : "Unreachable",
    };
  }
}

export async function getSystemHealth(): Promise<SystemHealth> {
  const backendUrl = getBackendUrl();
  const [database, backend] = await Promise.all([checkDatabase(), checkBackend(backendUrl)]);
  const frontend: ServiceHealth = {
    status: "ok",
    version: packageJson.version,
  };

  const allOk = database.status === "ok" && backend.status === "ok";
  return {
    status: allOk ? "ok" : "degraded",
    checkedAt: new Date().toISOString(),
    services: { frontend, database, backend },
  };
}
