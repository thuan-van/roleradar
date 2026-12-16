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
  date,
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

import type { MatchBreakdown } from "../lib/matching/report";
import type { Suggestion } from "../lib/suggestions/suggestions";

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow();

// ---------------------------------------------------------------------------
// Enums
// ---------------------------------------------------------------------------

export const jobSource = pgEnum("job_source", ["greenhouse", "lever"]);

/**
 * The level a posting is for, in order. Keep in sync with Seniority in
 * backend/app/matching/seniority.py. "entry" includes new grads, "senior" staff and managers.
 */
export const jobSeniority = pgEnum("job_seniority", ["intern", "entry", "mid", "senior"]);

/**
 * Triage state of a matched job in the discovery feed. Deliberately has no "applied": whether
 * someone applied is recorded only in `applications`. See DECISIONS.md, ADR-006.
 */
export const matchStatus = pgEnum("match_status", ["new", "saved", "dismissed"]);

/** The application pipeline, in board order. */
export const applicationStatus = pgEnum("application_status", [
  "saved",
  "applied",
  "oa",
  "interview",
  "offer",
  "rejected",
]);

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
    /** The resume used for job matching. A user with any resumes has exactly one active. */
    isActive: boolean("is_active").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    check("resumes_file_name_length", sql`char_length(${t.fileName}) BETWEEN 1 AND 255`),
    index("resumes_user_id_created_at_idx").on(t.userId, t.createdAt.desc()),
    uniqueIndex("resumes_one_active_per_user_key")
      .on(t.userId)
      .where(sql`${t.isActive}`),
  ],
);

/**
 * Company job boards on Greenhouse or Lever. Shared: postings are public and large, so each board
 * is fetched and stored once. Who follows it is in tracked_boards. See DECISIONS.md, ADR-010.
 */
export const jobBoards = pgTable(
  "job_boards",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    source: jobSource("source").notNull(),
    /** The company's name in the provider's URLs. Lowercase for Greenhouse, which ignores case. */
    token: text("token").notNull(),
    company: text("company").notNull(),
    /** Null when no postings are stored: never synced, or pruned after the last user left. */
    lastSyncedAt: timestamp("last_synced_at", { withTimezone: true, mode: "date" }),
    /** Nobody may sync the board before this time. */
    nextSyncAt: timestamp("next_sync_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    /** Error code of the latest sync; null if it worked. */
    lastError: text("last_error"),
    createdAt: createdAt(),
  },
  (t) => [
    check("job_boards_token_format", sql`${t.token} ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$'`),
    check("job_boards_company_length", sql`char_length(${t.company}) BETWEEN 1 AND 200`),
    uniqueIndex("job_boards_source_token_key").on(t.source, t.token),
  ],
);

/** The boards a user follows. A user can see a posting only through one of these rows. */
export const trackedBoards = pgTable(
  "tracked_boards",
  {
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    boardId: uuid("board_id")
      .notNull()
      .references(() => jobBoards.id, { onDelete: "cascade" }),
    /** A paused board isn't synced for this user. Its postings stay visible. */
    isPaused: boolean("is_paused").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.boardId] }),
    index("tracked_boards_board_id_idx").on(t.boardId),
  ],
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
    boardId: uuid("board_id").references(() => jobBoards.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    company: text("company").notNull(),
    department: text("department"),
    location: text("location"),
    remote: boolean("remote").notNull().default(false),
    description: text("description"),
    url: text("url").notNull(),
    /** Both are worked out by FastAPI. Null until the board's next sync, for older postings. */
    seniority: jobSeniority("seniority"),
    isEngineering: boolean("is_engineering"),
    /** Also from FastAPI. Null until the next sync too, or if it couldn't tell. */
    isUs: boolean("is_us"),
    isEnglish: boolean("is_english"),
    postedAt: timestamp("posted_at", { withTimezone: true, mode: "date" }),
    /** When a sync found the posting gone from its board. Null while it's open. */
    closedAt: timestamp("closed_at", { withTimezone: true, mode: "date" }),
    /** Goes up when a sync changes the title or description, so old scores can be spotted. */
    contentVersion: integer("content_version").notNull().default(1),
    createdAt: createdAt(),
  },
  (t) => [
    // Ingestion upsert key.
    uniqueIndex("jobs_source_external_id_key").on(t.source, t.externalId),
    index("jobs_posted_at_idx").on(t.postedAt.desc()),
    index("jobs_company_idx").on(t.company),
    index("jobs_board_posted_idx").on(t.boardId, t.postedAt.desc()),
    // Finds expired postings to delete.
    index("jobs_closed_at_idx")
      .on(t.closedAt)
      .where(sql`${t.closedAt} IS NOT NULL`),
  ],
);

/**
 * How well a posting fits one of a user's resumes, filled in automatically. Derived data: it can
 * be deleted and worked out again. See DECISIONS.md, ADR-011.
 */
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
    /** Null when the posting can't be scored, for example because it names no skills. */
    score: smallint("score"),
    /** The posting names so few skills that the score says little. */
    fewSkills: boolean("few_skills").notNull().default(false),
    /** jobs.content_version and SCORING_VERSION when scored. If either has moved on, it's stale. */
    jobVersion: integer("job_version").notNull().default(0),
    scoringVersion: text("scoring_version").notNull().default(""),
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

/**
 * Applications a user is tracking. Never references job_matches or resumes, so re-scoring a job
 * or deleting a resume can't affect it. Company, role and URL are the user's own copy: the
 * application outlives the posting it came from.
 */
export const applications = pgTable(
  "applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** Set when created from an ingested posting; null for manual entries. */
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    company: text("company").notNull(),
    roleTitle: text("role_title").notNull(),
    jobUrl: text("job_url"),
    status: applicationStatus("status").notNull().default("saved"),
    notes: text("notes"),
    /** Calendar date in the user's own time zone. */
    appliedDate: date("applied_date", { mode: "string" }),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (t) => [
    check("applications_company_length", sql`char_length(${t.company}) BETWEEN 1 AND 200`),
    check("applications_role_title_length", sql`char_length(${t.roleTitle}) BETWEEN 1 AND 200`),
    index("applications_user_status_updated_idx").on(t.userId, t.status, t.updatedAt.desc()),
    // The same posting can't be tracked twice. Manual entries (null job_id) are unrestricted.
    uniqueIndex("applications_user_job_key")
      .on(t.userId, t.jobId)
      .where(sql`${t.jobId} IS NOT NULL`),
  ],
);

/** Append-only status history: one row on creation and one per move. */
export const applicationEvents = pgTable(
  "application_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    /** Null for the creation event. */
    fromStatus: applicationStatus("from_status"),
    toStatus: applicationStatus("to_status").notNull(),
    // clock_timestamp(), not now(): now() is the transaction's start time, which would put
    // moves that waited on each other's row lock in the wrong order.
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (t) => [index("application_events_application_created_idx").on(t.applicationId, t.createdAt)],
);

/**
 * Scores of a resume against a job description the user pasted. Separate from job_matches, which
 * points to postings shared by all users: pasted text is private. Reports link to an application
 * but never change it. See DECISIONS.md, ADR-008.
 */
export const matchReports = pgTable(
  "match_reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    resumeId: uuid("resume_id")
      .notNull()
      .references(() => resumes.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id").references(() => applications.id, {
      onDelete: "set null",
    }),
    jobTitle: text("job_title"),
    jobDescription: text("job_description").notNull(),
    score: smallint("score").notNull(),
    breakdown: jsonb("breakdown").$type<MatchBreakdown>().notNull(),
    /** SCORING_VERSION in backend/app/matching/score.py when this was scored. */
    scoringVersion: text("scoring_version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    check("match_reports_score_range", sql`${t.score} BETWEEN 0 AND 100`),
    check("match_reports_job_title_length", sql`char_length(${t.jobTitle}) BETWEEN 1 AND 200`),
    index("match_reports_user_created_idx").on(t.userId, t.createdAt.desc()),
    index("match_reports_resume_id_idx").on(t.resumeId),
    index("match_reports_application_id_idx").on(t.applicationId),
  ],
);

/**
 * The latest LLM-written bullet suggestions for a report, kept so that reading them again costs
 * nothing. The report, its score and the resume are never changed. See DECISIONS.md, ADR-009.
 */
export const bulletSuggestions = pgTable(
  "bullet_suggestions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    matchReportId: uuid("match_report_id")
      .notNull()
      .references(() => matchReports.id, { onDelete: "cascade" }),
    suggestions: jsonb("suggestions").$type<Suggestion[]>().notNull(),
    model: text("model").notNull(),
    /** PROMPT_VERSION in backend/app/suggestions/prompt.py. */
    promptVersion: text("prompt_version").notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("bullet_suggestions_match_report_key").on(t.matchReportId),
    index("bullet_suggestions_user_id_idx").on(t.userId),
  ],
);

/**
 * One row per LLM request that cost money or may have, for the daily limit and cost tracking.
 * Deliberately not linked to a report: deleting one must not give its request back.
 */
export const llmRequests = pgTable(
  "llm_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    createdAt: createdAt(),
    /** Null while the request is running. */
    finishedAt: timestamp("finished_at", { withTimezone: true, mode: "date" }),
  },
  (t) => [index("llm_requests_user_created_idx").on(t.userId, t.createdAt.desc())],
);

/** Stops scheduled runs from overlapping. A lock that has expired can be taken. */
export const cronLocks = pgTable("cron_locks", {
  name: text("name").primaryKey(),
  holder: uuid("holder").notNull(),
  lockedUntil: timestamp("locked_until", { withTimezone: true, mode: "date" }).notNull(),
});

/**
 * Counts login, sign-up and resume upload attempts. One row per counter, reused once it expires.
 * The key is hashed, because it stands for an IP address, an email or a user. See DECISIONS.md,
 * ADR-013 and ADR-014.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  // Finds expired rows to delete.
  (t) => [index("rate_limits_expires_at_idx").on(t.expiresAt)],
);

// ---------------------------------------------------------------------------
// Relations (for the relational query API: db.query.users.findMany({ with: ... }))
// ---------------------------------------------------------------------------

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  sessions: many(sessions),
  resumes: many(resumes),
  jobMatches: many(jobMatches),
  applications: many(applications),
  matchReports: many(matchReports),
  trackedBoards: many(trackedBoards),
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
  matchReports: many(matchReports),
}));

export const jobBoardsRelations = relations(jobBoards, ({ many }) => ({
  jobs: many(jobs),
  trackedBoards: many(trackedBoards),
}));

export const trackedBoardsRelations = relations(trackedBoards, ({ one }) => ({
  user: one(users, { fields: [trackedBoards.userId], references: [users.id] }),
  board: one(jobBoards, { fields: [trackedBoards.boardId], references: [jobBoards.id] }),
}));

export const jobsRelations = relations(jobs, ({ one, many }) => ({
  board: one(jobBoards, { fields: [jobs.boardId], references: [jobBoards.id] }),
  jobMatches: many(jobMatches),
}));

export const jobMatchesRelations = relations(jobMatches, ({ one }) => ({
  user: one(users, { fields: [jobMatches.userId], references: [users.id] }),
  job: one(jobs, { fields: [jobMatches.jobId], references: [jobs.id] }),
  resume: one(resumes, { fields: [jobMatches.resumeId], references: [resumes.id] }),
}));

export const applicationsRelations = relations(applications, ({ one, many }) => ({
  user: one(users, { fields: [applications.userId], references: [users.id] }),
  job: one(jobs, { fields: [applications.jobId], references: [jobs.id] }),
  events: many(applicationEvents),
  matchReports: many(matchReports),
}));

export const matchReportsRelations = relations(matchReports, ({ one }) => ({
  user: one(users, { fields: [matchReports.userId], references: [users.id] }),
  resume: one(resumes, { fields: [matchReports.resumeId], references: [resumes.id] }),
  application: one(applications, {
    fields: [matchReports.applicationId],
    references: [applications.id],
  }),
  bulletSuggestions: one(bulletSuggestions),
}));

export const bulletSuggestionsRelations = relations(bulletSuggestions, ({ one }) => ({
  user: one(users, { fields: [bulletSuggestions.userId], references: [users.id] }),
  matchReport: one(matchReports, {
    fields: [bulletSuggestions.matchReportId],
    references: [matchReports.id],
  }),
}));

export const llmRequestsRelations = relations(llmRequests, ({ one }) => ({
  user: one(users, { fields: [llmRequests.userId], references: [users.id] }),
}));

export const applicationEventsRelations = relations(applicationEvents, ({ one }) => ({
  application: one(applications, {
    fields: [applicationEvents.applicationId],
    references: [applications.id],
  }),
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
export type JobBoard = typeof jobBoards.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type NewJob = typeof jobs.$inferInsert;
export type JobMatch = typeof jobMatches.$inferSelect;
export type NewJobMatch = typeof jobMatches.$inferInsert;
export type JobSource = (typeof jobSource.enumValues)[number];
export type JobSeniority = (typeof jobSeniority.enumValues)[number];
export type MatchStatus = (typeof matchStatus.enumValues)[number];
export type Application = typeof applications.$inferSelect;
export type ApplicationEvent = typeof applicationEvents.$inferSelect;
export type ApplicationStatus = (typeof applicationStatus.enumValues)[number];
export type MatchReport = typeof matchReports.$inferSelect;
export type BulletSuggestions = typeof bulletSuggestions.$inferSelect;
