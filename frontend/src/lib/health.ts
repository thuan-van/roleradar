import "server-only";

export type ServiceStatus = "ok" | "down";

export type ServiceHealth = {
  status: ServiceStatus;
  version?: string;
  latencyMs?: number;
  error?: string;
};

export type SystemHealth = {
  status: "ok" | "degraded";
  checkedAt: string;
  services: {
    frontend: ServiceHealth;
    backend: ServiceHealth & { url: string };
  };
};

const BACKEND_TIMEOUT_MS = 2000;

export function getBackendUrl(): string {
  return (process.env.BACKEND_URL ?? "http://localhost:8000").replace(/\/+$/, "");
}

async function checkBackend(baseUrl: string): Promise<ServiceHealth> {
  const started = performance.now();
  try {
    const res = await fetch(`${baseUrl}/health`, {
      cache: "no-store",
      signal: AbortSignal.timeout(BACKEND_TIMEOUT_MS),
    });
    const latencyMs = Math.round(performance.now() - started);

    if (!res.ok) {
      return { status: "down", latencyMs, error: `HTTP ${res.status}` };
    }

    const body: unknown = await res.json();
    if (
      typeof body !== "object" ||
      body === null ||
      (body as { status?: unknown }).status !== "ok"
    ) {
      return { status: "down", latencyMs, error: "Unexpected response body" };
    }

    const version = (body as { version?: unknown }).version;
    return {
      status: "ok",
      latencyMs,
      version: typeof version === "string" ? version : undefined,
    };
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    return {
      status: "down",
      error: isTimeout
        ? `Timed out after ${BACKEND_TIMEOUT_MS}ms`
        : "Unreachable",
    };
  }
}

export async function getSystemHealth(): Promise<SystemHealth> {
  const backendUrl = getBackendUrl();
  const backend = await checkBackend(backendUrl);
  const frontend: ServiceHealth = {
    status: "ok",
    version: process.env.npm_package_version,
  };

  return {
    status: backend.status === "ok" ? "ok" : "degraded",
    checkedAt: new Date().toISOString(),
    services: {
      frontend,
      backend: { ...backend, url: backendUrl },
    },
  };
}
