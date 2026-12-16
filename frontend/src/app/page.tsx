import Link from "next/link";

import { auth } from "@/auth";
import { getSystemHealth, type ServiceHealth } from "@/lib/health";

export const dynamic = "force-dynamic";

const BADGE_STYLES: Record<ServiceHealth["status"], { label: string; pill: string; dot: string }> = {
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
  down: {
    label: "Down",
    pill: "bg-red-50 text-red-700 ring-red-200",
    dot: "bg-red-500",
  },
};

function StatusBadge({ status }: { status: ServiceHealth["status"] }) {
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
}: {
  name: string;
  description: string;
  health: ServiceHealth;
  details?: (string | undefined)[];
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
            health.error,
          ]
            .filter(Boolean)
            .join(" · ") || " "}
        </p>
      </div>
      <StatusBadge status={health.status} />
    </li>
  );
}

export default async function Home() {
  // Only the cookie is checked here, not the database, so this page still renders (and reports
  // the outage) when the database is down.
  const [health, session] = await Promise.all([getSystemHealth(), auth()]);
  const signedIn = Boolean(session?.user?.id);
  const { frontend, database, backend } = health.services;
  const allOk = health.status === "ok";

  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight text-neutral-900">
        RoleRadar
      </h1>
      <p className="mt-2 text-neutral-600">
        Job application tracker and resume matcher for new-grad engineers.
      </p>

      <nav className="mt-6 flex gap-3 text-sm font-medium">
        {signedIn ? (
          <Link href="/dashboard" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
            Go to dashboard
          </Link>
        ) : (
          <>
            <Link href="/signup" className="rounded-lg bg-neutral-900 px-4 py-2 text-white">
              Sign up
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-neutral-900"
            >
              Log in
            </Link>
          </>
        )}
      </nav>

      <section className="mt-10 rounded-xl border border-neutral-200 bg-white px-6 shadow-sm">
        <div className="flex items-center justify-between border-b border-neutral-100 py-4">
          <h2 className="font-semibold text-neutral-900">System status</h2>
          <span
            className={`text-sm font-medium ${allOk ? "text-emerald-700" : "text-amber-700"}`}
          >
            {allOk ? "All systems operational" : "Degraded"}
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
        <Link href="/" prefetch={false} className="underline hover:text-neutral-600">
          Refresh
        </Link>
      </p>
    </main>
  );
}
