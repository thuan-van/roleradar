import type { Metadata } from "next";
import Link from "next/link";

import { Logo } from "./logo";

export const metadata: Metadata = { title: "Page not found · RoleRadar" };

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <span className="flex items-center gap-2 font-semibold text-neutral-900">
        <Logo />
        RoleRadar
      </span>
      <h1 className="mt-6 text-2xl font-semibold tracking-tight text-neutral-900">Page not found</h1>
      <p className="mt-2 text-neutral-600">
        It may have been deleted, or it belongs to another account.
      </p>
      <p className="mt-6">
        <Link
          href="/jobs"
          className="inline-block rounded-lg bg-accent px-4 py-2 text-sm font-medium text-white hover:bg-accent-dark"
        >
          Go to your jobs
        </Link>
      </p>
    </main>
  );
}
