import "server-only";

import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { cache } from "react";

import { auth } from "@/auth";
import { getDb, schema } from "@/db";
import { isReadOnly, READ_ONLY } from "@/lib/demo";

export type CurrentUser = { id: string; name: string | null; email: string | null };

/**
 * The signed-in user, or null. Looks the user up on every request (once per render), so a
 * session cookie stops working as soon as its user is deleted.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const session = await auth();
  const id = session?.user?.id;
  if (!id) return null;

  const [user] = await getDb()
    .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
    .from(schema.users)
    .where(eq(schema.users.id, id))
    .limit(1);
  return user ?? null;
});

/** Call this in every protected page. Anything that changes data needs requireEditor(). */
export async function requireUser(): Promise<CurrentUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

/**
 * Call this in every server action that changes data or costs money. The public demo account gets
 * an error to return instead of a user.
 */
export async function requireEditor(): Promise<CurrentUser | { error: string }> {
  const user = await requireUser();
  return isReadOnly(user.id) ? { error: READ_ONLY } : user;
}
