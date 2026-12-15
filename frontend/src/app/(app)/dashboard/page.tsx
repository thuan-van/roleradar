import type { Metadata } from "next";

import { logOut } from "@/server/auth-actions";
import { backendFetch } from "@/server/backend-client";
import { requireUser } from "@/server/current-user";

export const metadata: Metadata = { title: "Dashboard · RoleRadar" };

/** The user id FastAPI read from our signed token, or null if it couldn't confirm one. */
async function fetchBackendUserId(): Promise<string | null> {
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

export default async function DashboardPage() {
  // Outside the try/catch above, because redirect() works by throwing.
  const user = await requireUser();
  const confirmed = (await fetchBackendUserId()) === user.id;

  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-3xl font-semibold tracking-tight text-neutral-900">Dashboard</h1>
        <form action={logOut}>
          <button
            type="submit"
            className="rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-medium text-neutral-900 hover:bg-neutral-50"
          >
            Log out
          </button>
        </form>
      </div>
      <p className="mt-2 text-neutral-600">Signed in as {user.email ?? user.name ?? "GitHub user"}</p>

      <section className="mt-10 rounded-xl border border-neutral-200 bg-white p-6 shadow-sm">
        <h2 className="font-semibold text-neutral-900">Your applications</h2>
        <p className="mt-1 text-sm text-neutral-500">The application pipeline arrives in Step 4.</p>
      </section>

      <p className={`mt-4 text-xs ${confirmed ? "text-emerald-700" : "text-amber-700"}`}>
        {confirmed ? "Identity confirmed by the backend" : "The backend could not confirm your identity"}
      </p>
    </main>
  );
}
