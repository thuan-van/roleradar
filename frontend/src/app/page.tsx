import Image from "next/image";
import Link from "next/link";

import { auth } from "@/auth";
import { isPublicDemo, isReadOnly } from "@/lib/demo";
import { leaveDemoToSignUp, startDemo } from "@/server/auth-actions";

import { Logo } from "./logo";
import feed from "./screenshot-jobs.png";

export const dynamic = "force-dynamic";

const REPOSITORY = "https://github.com/thuan-van/roleradar";
const PRIMARY =
  "inline-block rounded-lg bg-accent px-5 py-2.5 font-medium text-white hover:bg-accent-dark";
const SECONDARY =
  "inline-block rounded-lg border border-neutral-300 bg-white px-5 py-2.5 font-medium text-neutral-900 hover:bg-neutral-100";

const POINTS = [
  {
    title: "Scores you can check",
    text: "Every posting gets a 0–100 match against your resume, with the skills you have, the ones you're missing and every point taken off. Fixed rules, so the same text always gets the same score.",
  },
  {
    title: "AI that gets checked",
    text: "Claude suggests clearer wording for your resume bullets. Code then drops any suggestion that adds a skill, number or name the original bullet doesn't have.",
  },
  {
    title: "From posting to offer",
    text: "Follow companies on Greenhouse and Lever, see early-career engineering roles first, and track each application from saved to offer.",
  },
];

/** Must not wait for FastAPI or the database: it's the first thing a visitor sees. */
export default async function Home() {
  const userId = (await auth())?.user?.id;
  const inDemo = userId !== undefined && isReadOnly(userId);

  return (
    <div className="flex min-h-screen flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 py-5 text-sm">
        <span className="flex items-center gap-2 font-semibold text-neutral-900">
          <Logo />
          RoleRadar
        </span>
        <nav className="flex items-center gap-5 text-neutral-600">
          <a href={REPOSITORY} className="hover:text-neutral-900">
            GitHub
          </a>
          {!userId && (
            <Link href="/login" className="hover:text-neutral-900">
              Log in
            </Link>
          )}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-14 sm:py-20">
        <h1 className="max-w-2xl text-4xl font-semibold tracking-tight text-neutral-900 sm:text-5xl">
          Find the new-grad roles that fit your resume
        </h1>
        <p className="mt-5 max-w-2xl text-lg text-neutral-600">
          RoleRadar collects engineering jobs from the companies you follow, scores each one against
          your resume, shows why, and tracks your applications.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          {userId ? (
            <Link href={inDemo ? "/jobs" : "/applications"} className={PRIMARY}>
              {inDemo ? "Back to the demo" : "Open RoleRadar"}
            </Link>
          ) : (
            isPublicDemo() && (
              <form action={startDemo}>
                <button type="submit" className={PRIMARY}>
                  Try the live demo
                </button>
              </form>
            )
          )}
          {inDemo && (
            <form action={leaveDemoToSignUp}>
              <button type="submit" className={SECONDARY}>
                Sign up
              </button>
            </form>
          )}
          {!userId && (
            <Link href="/signup" className={isPublicDemo() ? SECONDARY : PRIMARY}>
              Sign up
            </Link>
          )}
        </div>
        {!userId && isPublicDemo() && (
          <p className="mt-3 text-sm text-neutral-500">No account needed. The demo data is made up.</p>
        )}

        <Image
          src={feed}
          alt="The job feed: postings with their match scores, the skills that are missing and how far each application got"
          priority
          sizes="(min-width: 1024px) 976px, 100vw"
          className="mt-12 rounded-xl border border-neutral-200 shadow-lg"
        />

        <ul className="mt-16 grid gap-8 sm:grid-cols-3">
          {POINTS.map(({ title, text }) => (
            <li key={title}>
              <h2 className="font-semibold text-neutral-900">{title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-neutral-600">{text}</p>
            </li>
          ))}
        </ul>
      </main>

      <footer className="mx-auto flex w-full max-w-5xl flex-wrap justify-between gap-3 border-t border-neutral-200 px-6 py-6 text-sm text-neutral-500">
        <span>Next.js, FastAPI and PostgreSQL</span>
        <Link href="/status" className="hover:text-neutral-900">
          System status
        </Link>
      </footer>
    </div>
  );
}
