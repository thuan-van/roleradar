import Link from "next/link";

import { logOut } from "@/server/auth-actions";

/** Shared header. Not a security boundary: each page calls requireUser() itself. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-neutral-50">
      <header className="border-b border-neutral-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3">
          <nav className="flex items-center gap-6 text-sm">
            <Link href="/" className="font-semibold text-neutral-900">
              RoleRadar
            </Link>
            <Link href="/dashboard" className="text-neutral-600 hover:text-neutral-900">
              Dashboard
            </Link>
            <Link href="/resumes" className="text-neutral-600 hover:text-neutral-900">
              Resumes
            </Link>
          </nav>
          <form action={logOut}>
            <button type="submit" className="text-sm text-neutral-600 hover:text-neutral-900">
              Log out
            </button>
          </form>
        </div>
      </header>
      {children}
    </div>
  );
}
