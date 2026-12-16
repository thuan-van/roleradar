import Link from "next/link";

import { logOut } from "@/server/auth-actions";

import { ScoringProvider, ScoringStatus } from "./scoring";

/** Shared header. Not a security boundary: each page calls requireUser() itself. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <ScoringProvider>
      <div className="min-h-screen bg-neutral-50">
        <header className="border-b border-neutral-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <nav className="flex items-center gap-3 text-sm sm:gap-6">
              <Link href="/" className="font-semibold text-neutral-900">
                RoleRadar
              </Link>
              <Link href="/dashboard" className="text-neutral-600 hover:text-neutral-900">
                Dashboard
              </Link>
              <Link href="/jobs" className="text-neutral-600 hover:text-neutral-900">
                Jobs
              </Link>
              <Link href="/resumes" className="text-neutral-600 hover:text-neutral-900">
                Resumes
              </Link>
              <Link href="/match" className="text-neutral-600 hover:text-neutral-900">
                Match
              </Link>
            </nav>
            <form action={logOut}>
              <button
                type="submit"
                className="text-sm whitespace-nowrap text-neutral-600 hover:text-neutral-900"
              >
                Log out
              </button>
            </form>
          </div>
        </header>
        <ScoringStatus />
        {children}
      </div>
    </ScoringProvider>
  );
}
