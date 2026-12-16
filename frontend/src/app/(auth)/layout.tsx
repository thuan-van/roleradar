import Link from "next/link";
import { redirect } from "next/navigation";

import { isGitHubEnabled } from "@/auth";
import { logInWithGitHub } from "@/server/auth-actions";
import { getCurrentUser } from "@/server/current-user";

export const dynamic = "force-dynamic";

export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  // Checks the database, not just the cookie: otherwise a deleted user's old cookie would
  // bounce between /login and /applications forever.
  if (await getCurrentUser()) redirect("/applications");

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6 py-16">
      <Link href="/" className="text-sm font-medium text-neutral-500 hover:text-neutral-900">
        RoleRadar
      </Link>
      {children}
      {isGitHubEnabled() && (
        <form action={logInWithGitHub} className="mt-4 border-t border-neutral-200 pt-4">
          <button
            type="submit"
            className="w-full rounded-lg border border-neutral-300 bg-white px-4 py-2 font-medium text-neutral-900 hover:bg-neutral-50"
          >
            Continue with GitHub
          </button>
        </form>
      )}
    </main>
  );
}
