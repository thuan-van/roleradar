import type { Metadata } from "next";
import Link from "next/link";

import { signUp } from "@/server/auth-actions";

import { AuthForm } from "../auth-form";

export const metadata: Metadata = { title: "Sign up · RoleRadar" };

export default function SignUpPage() {
  return (
    <>
      <h1 className="mt-2 mb-6 text-2xl font-semibold tracking-tight text-neutral-900">
        Create your account
      </h1>
      <AuthForm
        action={signUp}
        submitLabel="Sign up"
        passwordAutoComplete="new-password"
        passwordHint="At least 8 characters."
      />
      <p className="mt-4 text-sm text-neutral-600">
        Already have an account?{" "}
        <Link href="/login" className="underline hover:text-neutral-900">
          Log in
        </Link>
      </p>
    </>
  );
}
