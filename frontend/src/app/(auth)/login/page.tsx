import type { Metadata } from "next";
import Link from "next/link";

import { RATE_LIMITED_CODE, TOO_MANY_LOGINS } from "@/lib/auth/messages";
import { logIn } from "@/server/auth-actions";

import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Log in · RoleRadar" };

type Param = string | string[] | undefined;

/** Auth.js sends failed logins that didn't use our form here, such as GitHub's. */
function loginErrorMessage(error: Param, code: Param): string | undefined {
  if (!error) return undefined;
  if (code === RATE_LIMITED_CODE) return TOO_MANY_LOGINS;
  if (error === "demo") return "The demo isn't available right now.";
  return error === "OAuthAccountNotLinked"
    ? "That email already has an account. Log in with your email and password."
    : "Login failed. Please try again.";
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: Param; code?: Param }>;
}) {
  const { error, code } = await searchParams;

  return (
    <>
      <h1 className="mt-2 mb-6 text-2xl font-semibold tracking-tight text-neutral-900">Log in</h1>
      <AuthForm
        action={logIn}
        submitLabel="Log in"
        passwordAutoComplete="current-password"
        initialError={loginErrorMessage(error, code)}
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
