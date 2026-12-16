import "server-only";

import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { eq } from "drizzle-orm";
import NextAuth, { CredentialsSignin } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import GitHub from "next-auth/providers/github";

import { getDb, schema } from "@/db";
import { DEMO_USER_ID } from "@/db/demo-user.mjs";
import { clientIp } from "@/lib/auth/client-ip";
import { RATE_LIMITED_CODE } from "@/lib/auth/messages";
import { verifyPassword } from "@/lib/auth/password";
import { credentialsSchema } from "@/lib/auth/validation";
import { isPublicDemo } from "@/lib/demo";
import { refundLoginAttempt, takeLoginAttempt } from "@/server/rate-limit";

const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/** GitHub login is optional: it exists only when both keys are set. */
export function isGitHubEnabled(): boolean {
  return Boolean(process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET);
}

/** Auth.js puts the code in the URL when the login didn't come from our form. */
export class RateLimitedSignin extends CredentialsSignin {
  code = RATE_LIMITED_CODE;
}

const credentialsProvider = Credentials({
  credentials: { email: { type: "email" }, password: { type: "password" } },
  async authorize(input, request) {
    const parsed = credentialsSchema.safeParse(input);
    if (!parsed.success) return null;

    // Checked here, not in the login action, because Auth.js also accepts logins at
    // /api/auth/callback/credentials. Comes before the lookup, so known and unknown emails are
    // treated the same, and before the password check, so simultaneous guesses all count.
    const ip = clientIp(request.headers);
    if (!(await takeLoginAttempt(ip, parsed.data.email))) throw new RateLimitedSignin();

    const [user] = await getDb()
      .select({
        id: schema.users.id,
        name: schema.users.name,
        email: schema.users.email,
        image: schema.users.image,
        passwordHash: schema.users.passwordHash,
      })
      .from(schema.users)
      .where(eq(schema.users.email, parsed.data.email))
      .limit(1);

    // Runs even when there is no such user, so timing doesn't reveal which emails exist.
    const valid = await verifyPassword(parsed.data.password, user?.passwordHash);
    if (!user || !valid) return null;
    await refundLoginAttempt(ip, parsed.data.email);
    return { id: user.id, name: user.name, email: user.email, image: user.image };
  },
});

/** Opens the read-only demo account without a password. Only offered while the demo is public. */
const demoProvider = Credentials({
  id: "demo",
  credentials: {},
  async authorize() {
    const [user] = await getDb()
      .select({ id: schema.users.id, name: schema.users.name, email: schema.users.email })
      .from(schema.users)
      .where(eq(schema.users.id, DEMO_USER_ID))
      .limit(1);
    return user ?? null;
  },
});

// The config is a function so it is evaluated per request, not at import: `next build` needs
// neither a database nor secrets.
export const { handlers, auth, signIn, signOut } = NextAuth(() => {
  const providers: Provider[] = [credentialsProvider];
  // Accounts are never auto-linked by email (Auth.js's default): emails here are unverified,
  // so linking would let someone pre-register a victim's address and share their account.
  if (isGitHubEnabled()) providers.push(GitHub);
  if (isPublicDemo()) providers.push(demoProvider);

  return {
    adapter: DrizzleAdapter(getDb(), {
      usersTable: schema.users,
      accountsTable: schema.accounts,
      sessionsTable: schema.sessions,
      verificationTokensTable: schema.verificationTokens,
    }),
    providers,
    // The Credentials provider doesn't support database sessions. See DECISIONS.md, ADR-005.
    session: { strategy: "jwt", maxAge: SESSION_MAX_AGE_SECONDS },
    pages: { signIn: "/login", error: "/login" },
    logger: {
      error(error) {
        // A mistyped password is normal, not an error worth a stack trace.
        if (!(error instanceof CredentialsSignin)) console.error("[auth]", error);
      },
    },
    callbacks: {
      session({ session, token }) {
        session.user.id = token.sub ?? "";
        return session;
      },
    },
  };
});
