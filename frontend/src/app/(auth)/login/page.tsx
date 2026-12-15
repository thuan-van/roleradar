import type { Metadata } from "next";
import Link from "next/link";

import { logIn } from "@/server/auth-actions";

import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Log in · RoleRadar" };

/** Auth.js sends failed GitHub logins here with ?error=<code>. */
function oauthErrorMessage(code: string | string[] | undefined): string | undefined {
  if (!code) return undefined;
  return code === "OAuthAccountNotLinked"
    ? "That email already has an account. Log in with your email and password."
    : "Login failed. Please try again.";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string | string[] }>;
}) {
  const { error } = await searchParams;

  return (
    <>
      <h1 className="mt-2 mb-6 text-2xl font-semibold tracking-tight text-neutral-900">Log in</h1>
      <AuthForm
        action={logIn}
        submitLabel="Log in"
        passwordAutoComplete="current-password"
        initialError={oauthErrorMessage(error)}
      />
      <p className="mt-4 text-sm text-neutral-600">
        No account yet?{" "}
        <Link href="/signup" className="underline hover:text-neutral-900">
          Sign up
        </Link>
      </p>
    </>
  );
}
