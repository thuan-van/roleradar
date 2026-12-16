import Link from "next/link";

import { Logo } from "@/app/logo";
import { isReadOnly } from "@/lib/demo";
import { leaveDemoToSignUp, logOut } from "@/server/auth-actions";
import { getCurrentUser } from "@/server/current-user";

import { NavLink } from "./nav-link";
import { ReadOnlyProvider } from "./read-only";
import { ScoringProvider, ScoringStatus } from "./scoring";

/** Shared header. Not a security boundary: each page calls requireUser() itself. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  const readOnly = user !== null && isReadOnly(user.id);
  return (
    <ReadOnlyProvider value={readOnly}>
      <ScoringProvider>
        <div className="min-h-screen bg-neutral-50">
          {readOnly && (
            <form
              action={leaveDemoToSignUp}
              className="bg-neutral-900 px-4 py-2 text-center text-sm text-white"
            >
              You&apos;re exploring a read-only demo with made-up data.{" "}
              <button type="submit" className="font-medium underline">
                Sign up
              </button>{" "}
              to use your own resume.
            </form>
          )}
          <header className="border-b border-neutral-200 bg-white">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
              <Link href="/" className="flex items-center gap-2 font-semibold text-neutral-900">
                <Logo />
                RoleRadar
              </Link>
              <nav className="order-last flex w-full gap-5 text-sm sm:order-none sm:w-auto sm:flex-1 sm:gap-6 sm:pl-3">
                <NavLink href="/applications">Applications</NavLink>
                <NavLink href="/jobs">Jobs</NavLink>
                <NavLink href="/resumes">Resumes</NavLink>
                <NavLink href="/match">Match</NavLink>
              </nav>
              <form action={logOut}>
                <button
                  type="submit"
                  title={`Signed in as ${user?.email ?? user?.name ?? "GitHub user"}`}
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
    </ReadOnlyProvider>
  );
}
