import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import { auth } from "@/auth";
import { isReadOnly } from "@/lib/demo";
import { getSystemHealth, type ServiceHealth } from "@/lib/health";
import { backendFetch, wakeBackend } from "@/server/backend-client";

export const metadata: Metadata = { title: "Status · RoleRadar" };
export const dynamic = "force-dynamic";
/** Seconds. Waiting for FastAPI to wake (WAKE_MS in backend-client.ts), then the work itself. */
export const maxDuration = 150;

type Shown = ServiceHealth["status"] | "asleep";

const BADGE_STYLES: Record<Shown, { label: string; pill: string; dot: string }> = {
  ok: {
    label: "Operational",
    pill: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    dot: "bg-emerald-500",
  },
  degraded: {
    label: "Degraded",
    pill: "bg-amber-50 text-amber-800 ring-amber-200",
    dot: "bg-amber-500",
  },
  asleep: {
    label: "Waking up",
    pill: "bg-sky-50 text-sky-800 ring-sky-200",
    dot: "bg-sky-500",
  },
  down: {
    label: "Down",
    pill: "bg-red-50 text-red-700 ring-red-200",
    dot: "bg-red-500",
  },
};

function StatusBadge({ status }: { status: Shown }) {
  const style = BADGE_STYLES[status];
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${style.pill}`}
    >
      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
      {style.label}
    </span>
  );
}

function ServiceRow({
  name,
  description,
  health,
  details = [],
  asleep = false,
}: {
  name: string;
  description: string;
  health: ServiceHealth;
  details?: (string | undefined)[];
  asleep?: boolean;
}) {
  return (
    <li className="flex items-start justify-between gap-4 py-4">
      <div>
        <p className="font-medium text-neutral-900">{name}</p>
        <p className="text-sm text-neutral-500">{description}</p>
        <p className="mt-1 font-mono text-xs text-neutral-400">
          {[
            health.version && `v${health.version}`,
            health.latencyMs !== undefined && `${health.latencyMs} ms`,
            ...details,
            !asleep && health.error,
          ]
            .filter(Boolean)
            .join(" · ") || " "}
        </p>
      </div>
      <StatusBadge status={asleep ? "asleep" : health.status} />
    </li>
  );
}

/** The user id FastAPI read from our signed token, or null if it couldn't confirm one. */
async function fetchBackendUserId(): Promise<string | null> {
  if (!(await wakeBackend())) return null;
  try {
    const res = await backendFetch("/api/v1/me");
    if (!res.ok) return null;
    const body: { user_id?: unknown } = await res.json();
    return typeof body.user_id === "string" ? body.user_id : null;
  } catch (error) {
    console.error("Backend identity check failed:", error instanceof Error ? error.name : error);
    return null;
  }
}

async function BackendIdentity({ userId }: { userId: string }) {
  const confirmed = (await fetchBackendUserId()) === userId;
  return (
    <p className={`text-xs ${confirmed ? "text-emerald-700" : "text-amber-700"}`}>
      {confirmed ? "Identity confirmed by the backend" : "The backend could not confirm your identity"}
    </p>
  );
}

export default async function StatusPage() {
  // Only the cookie is checked here, not the database, so this page still renders (and reports
  // the outage) when the database is down.
  const [health, session] = await Promise.all([getSystemHealth(), auth()]);
  const userId = session?.user?.id;
  const { frontend, database, backend } = health.services;
  const allOk = health.status === "ok";
  // Render holds requests while the service starts, so a timeout means that and not an outage.
  const asleep = backend.status === "down" && Boolean(backend.error?.startsWith("Timed out"));
  const summary = allOk
    ? "All systems operational"
    : asleep && database.status === "ok"
      ? "Backend is waking up"
      : "Degraded";

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <Link href="/" className="text-sm font-medium text-neutral-500 hover:text-neutral-900">
        ← RoleRadar
      </Link>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight text-neutral-900">System status</h1>

      <section className="mt-6 rounded-xl border border-neutral-200 bg-white px-6 shadow-sm">
        <div className="flex items-center justify-between border-b border-neutral-100 py-4">
          <h2 className="font-semibold text-neutral-900">Services</h2>
          <span
            className={`text-sm font-medium ${allOk ? "text-emerald-700" : "text-amber-700"}`}
          >
            {summary}
          </span>
        </div>
        <ul className="divide-y divide-neutral-100">
          <ServiceRow
            name="Frontend"
            description="Next.js app: UI, auth, application tracker"
            health={frontend}
          />
          <ServiceRow
            name="Database"
            description="PostgreSQL, queried by the Next.js server"
            health={database}
          />
          <ServiceRow
            name="Backend"
            description="FastAPI service: matching + ingestion. Sleeps when idle, and takes about a minute to wake."
            health={backend}
            asleep={asleep}
            details={[backend.database && `DB: ${backend.database}`]}
          />
        </ul>
      </section>

      <p className="mt-4 text-xs text-neutral-400">
        Checked at {new Date(health.checkedAt).toLocaleString("en-US", { timeZone: "UTC" })} UTC ·{" "}
        <a href="/api/health" className="underline hover:text-neutral-600">
          JSON
        </a>{" "}
        ·{" "}
        <Link href="/status" prefetch={false} className="underline hover:text-neutral-600">
          Refresh
        </Link>
      </p>
      {userId && !isReadOnly(userId) && (
        <div className="mt-2 min-h-4">
          {/* Loads separately, so a slow or stopped backend never holds up the page. */}
          <Suspense fallback={null}>
            <BackendIdentity userId={userId} />
          </Suspense>
        </div>
      )}
    </main>
  );
}
