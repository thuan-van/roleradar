"use server";

import { AuthError } from "next-auth";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { RateLimitedSignin, signIn, signOut } from "@/auth";
import { getDb, schema } from "@/db";
import { clientIp } from "@/lib/auth/client-ip";
import {
  SIGNED_UP_BUT_LIMITED,
  TOO_MANY_LOGINS,
  TOO_MANY_SIGN_UPS,
} from "@/lib/auth/messages";
import { hashPassword } from "@/lib/auth/password";
import { credentialsSchema } from "@/lib/auth/validation";
import { isPublicDemo } from "@/lib/demo";

import { clearLoginAttempts, takeSignUpAttempt } from "./rate-limit";

export type AuthFormState = { error?: string; email?: string };

// Always the same destination: there is no redirect parameter to abuse.
const AFTER_LOGIN = "/applications";
const INVALID_LOGIN = "Invalid email or password";
const UNEXPECTED = "Something went wrong. Please try again.";

function readForm(formData: FormData) {
  const text = (name: string) => {
    const value = formData.get(name);
    return typeof value === "string" ? value : "";
  };
  return { email: text("email"), password: text("password") };
}

/** Signs in and redirects. Returns only on failure (Next.js redirects by throwing). */
async function startSession(
  input: { email: string; password: string },
  limitedMessage = TOO_MANY_LOGINS,
): Promise<AuthFormState> {
  try {
    await signIn("credentials", { ...input, redirectTo: AFTER_LOGIN });
    return {};
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
    if (error instanceof RateLimitedSignin) return { error: limitedMessage, email: input.email };
    return {
      error: error.type === "CredentialsSignin" ? INVALID_LOGIN : UNEXPECTED,
      email: input.email,
    };
  }
}

export async function logIn(_state: AuthFormState, formData: FormData): Promise<AuthFormState> {
  return startSession(readForm(formData));
}

export async function signUp(_state: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const input = readForm(formData);
  const parsed = credentialsSchema.safeParse(input);
  if (!parsed.success) {
    return { error: parsed.error.issues[0].message, email: input.email };
  }

  const { email, password } = parsed.data;
  try {
    const ip = clientIp(await headers());
    if (!(await takeSignUpAttempt(ip))) return { error: TOO_MANY_SIGN_UPS, email: input.email };

    const passwordHash = await hashPassword(password);
    // One atomic statement, so simultaneous sign-ups can't race. An existing row (including a
    // GitHub-only account) is left untouched: sign-up never adds a password to it.
    const created = await getDb()
      .insert(schema.users)
      .values({ email, passwordHash })
      .onConflictDoNothing({ target: schema.users.email })
      .returning({ id: schema.users.id });
    if (created.length === 0) {
      return { error: "An account with this email already exists", email: input.email };
    }
    // They may have tried to log in before signing up. Those attempts guessed nothing.
    await clearLoginAttempts(ip, email);
  } catch (error) {
    // The driver's message can include query parameters, so log only the error type.
    console.error("Sign-up failed:", error instanceof Error ? error.name : "unknown error");
    return { error: UNEXPECTED, email: input.email };
  }
  return startSession({ email, password }, SIGNED_UP_BUT_LIMITED);
}

export async function logInWithGitHub(): Promise<void> {
  await signIn("github", { redirectTo: AFTER_LOGIN });
}

/** Opens the public demo, or explains on the login page why it can't. */
export async function startDemo(): Promise<void> {
  const unavailable = "/login?error=demo";
  if (!isPublicDemo()) redirect(unavailable);
  try {
    await signIn("demo", { redirectTo: "/jobs" });
  } catch (error) {
    // Nobody has run `pnpm db:seed` there. Next.js redirects by throwing, so pass the rest on.
    if (error instanceof AuthError) redirect(unavailable);
    throw error;
  }
}

/** The sign-up page sends anyone who's logged in to the app, so this logs out of the demo first. */
export async function leaveDemoToSignUp(): Promise<void> {
  await signOut({ redirectTo: "/signup" });
}

export async function logOut(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
