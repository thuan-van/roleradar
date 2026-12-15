"use server";

import { AuthError } from "next-auth";

import { signIn, signOut } from "@/auth";
import { getDb, schema } from "@/db";
import { hashPassword } from "@/lib/auth/password";
import { credentialsSchema } from "@/lib/auth/validation";

export type AuthFormState = { error?: string; email?: string };

// Always the same destination: there is no redirect parameter to abuse.
const AFTER_LOGIN = "/dashboard";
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
async function startSession(input: { email: string; password: string }): Promise<AuthFormState> {
  try {
    await signIn("credentials", { ...input, redirectTo: AFTER_LOGIN });
    return {};
  } catch (error) {
    if (!(error instanceof AuthError)) throw error;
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
  } catch (error) {
    // The driver's message can include query parameters, so log only the error type.
    console.error("Sign-up failed:", error instanceof Error ? error.name : "unknown error");
    return { error: UNEXPECTED, email: input.email };
  }
  return startSession({ email, password });
}

export async function logInWithGitHub(): Promise<void> {
  await signIn("github", { redirectTo: AFTER_LOGIN });
}

export async function logOut(): Promise<void> {
  await signOut({ redirectTo: "/login" });
}
