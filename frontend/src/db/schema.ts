/**
 * RoleRadar database schema: the single source of truth for every table.
 *
 * Conventions:
 * - TypeScript property names are camelCase; database column names are explicit snake_case
 *   so the FastAPI service (SQLAlchemy) reads them naturally.
 * - All timestamps are `timestamptz`.
 * - Auth.js adapter tables (users, accounts, sessions, verification_tokens) follow the
 *   @auth/drizzle-adapter shape, which is why users.id is text rather than uuid.
 *
 * After changing this file: `pnpm db:generate` (commit the SQL in drizzle/) and `pnpm db:push`.
 */
import type { AdapterAccountType } from "next-auth/adapters";
import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const jobSource = pgEnum("job_source", ["greenhouse", "lever"]);

/** Triage state of a matched job for one user (not the application pipeline). */
export const matchStatus = pgEnum("match_status", ["new", "saved", "applied", "dismissed"]);

// ---------------------------------------------------------------------------
// Auth.js adapter tables
// ---------------------------------------------------------------------------

export const users = pgTable(
  "users",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    name: text("name"),
    email: text("email").unique(),
    emailVerified: timestamp("email_verified", { withTimezone: true, mode: "date" }),
    image: text("image"),
    /** bcrypt hash; null for OAuth-only users. Never select this outside of login. */
    passwordHash: text("password_hash"),
    createdAt: createdAt(),
  },
  // Keeps the unique constraint on email effectively case-insensitive.
  (t) => [check("users_email_lowercase", sql`${t.email} = lower(${t.email})`)],
);

export const accounts = pgTable(
  "accounts",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("provider_account_id").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index("accounts_user_id_idx").on(t.userId),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    sessionToken: text("session_token").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expires: timestamp("expires", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [index("sessions_user_id_idx").on(t.userId)],
);

export const verificationTokens = pgTable(
  "verification_tokens",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { withTimezone: true, mode: "date" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.identifier, t.token] })],
);

// ---------------------------------------------------------------------------
// Domain tables
// ---------------------------------------------------------------------------

export const resumes = pgTable(
  "resumes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    fileName: text("file_name").notNull(),
    rawText: text("raw_text").notNull(),
    parsedSkills: jsonb("parsed_skills")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: createdAt(),
  },
  (t) => [index("resumes_user_id_created_at_idx").on(t.userId, t.createdAt.desc())],
);

/**
 * Job postings ingested from public ATS job boards. Global (not per-user): a posting is
 * stored once no matter how many users watch the company; per-user state lives in job_matches.
 */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    externalId: text("external_id").notNull(),
    source: jobSource("source").notNull(),
    title: text("title").notNull(),
    company: text("company").notNull(),
    location: text("location"),
    remote: boolean("remote").notNull().default(false),
    description: text("description"),
    url: text("url").notNull(),
    postedAt: timestamp("posted_at", { withTimezone: true, mode: "date" }),
    createdAt: createdAt(),
  },
  (t) => [
    // Ingestion upsert key.
    uniqueIndex("jobs_source_external_id_key").on(t.source, t.externalId),
    index("jobs_posted_at_idx").on(t.postedAt.desc()),
    index("jobs_company_idx").on(t.company),
  ],
);

export const jobMatches = pgTable(
  "job_matches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    jobId: uuid("job_id")
      .notNull()
      .references(() => jobs.id, { onDelete: "cascade" }),
    resumeId: uuid("resume_id")
      .notNull()
      .references(() => resumes.id, { onDelete: "cascade" }),
    score: smallint("score").notNull(),
    missingSkills: jsonb("missing_skills")
      .$type<string[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    status: matchStatus("status").notNull().default("new"),
    createdAt: createdAt(),
  },
  (t) => [
    check("job_matches_score_range", sql`${t.score} BETWEEN 0 AND 100`),
    uniqueIndex("job_matches_user_job_resume_key").on(t.userId, t.jobId, t.resumeId),
    // "Best new matches for this user" feed.
    index("job_matches_user_status_score_idx").on(t.userId, t.status, t.score.desc()),
  ],
);

// ---------------------------------------------------------------------------
// Relations (for the relational query API: db.query.users.findMany({ with: ... }))
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  sessions: many(sessions),
  resumes: many(resumes),
  jobMatches: many(jobMatches),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const resumesRelations = relations(resumes, ({ one, many }) => ({
  user: one(users, { fields: [resumes.userId], references: [users.id] }),
  jobMatches: many(jobMatches),
}));

export const jobsRelations = relations(jobs, ({ many }) => ({
  jobMatches: many(jobMatches),
}));

export const jobMatchesRelations = relations(jobMatches, ({ one }) => ({
  user: one(users, { fields: [jobMatches.userId], references: [users.id] }),
  job: one(jobs, { fields: [jobMatches.jobId], references: [jobs.id] }),
  resume: one(resumes, { fields: [jobMatches.resumeId], references: [resumes.id] }),
}));

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Account = typeof accounts.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type Resume = typeof resumes.$inferSelect;
export type NewResume = typeof resumes.$inferInsert;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type JobMatch = typeof jobMatches.$inferSelect;
export type NewJobMatch = typeof jobMatches.$inferInsert;
export type JobSource = (typeof jobSource.enumValues)[number];
export type MatchStatus = (typeof matchStatus.enumValues)[number];
