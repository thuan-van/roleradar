// Creates a demo account with boards, scored postings, applications and match reports:
//
//   pnpm db:seed
//
// Running it again resets the demo account and the demo boards, and nothing else. It needs no
// running server and contacts nothing but the database. See DECISIONS.md, ADR-015.
//
// The content is in seed/demo.json. Scores come from the real scorer: after changing demo.json,
// run `python scripts/score_demo_data.py` in backend/.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import bcrypt from "bcryptjs";
import { config } from "dotenv";
import postgres from "postgres";

import { chooseTarget, LOCAL_PASSWORD } from "./seed/target.mjs";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const read = (path) => JSON.parse(readFileSync(here(path), "utf8"));

const demo = read("./seed/demo.json");
const scores = read("./seed/scores.json");

/** The same as in src/lib/auth/password.ts. */
const BCRYPT_COST = 12;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Always the same for the same item, so links to demo pages and the login survive a reset. */
function id(kind, key) {
  const hex = createHash("sha256").update(`roleradar-demo:${kind}:${key}`).digest("hex");
  // Shaped like a random UUID (version 4), which is what the app expects.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

const USER_ID = id("user", "demo");
const RESUME_ID = id("resume", "demo");

/** Every row to insert, in an order that satisfies the foreign keys. */
function buildRows(tx, passwordHash) {
  const now = Date.now();
  const daysAgo = (days) => new Date(now - days * DAY_MS);
  /** A calendar date in this machine's time zone, as the browser would send it. */
  const localDate = (date) =>
    [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      .map((part) => String(part).padStart(2, "0"))
      .join("-");
  const item = (list, key) => {
    const found = list.find((candidate) => candidate.key === key);
    if (!found) throw new Error(`demo.json refers to "${key}", which doesn't exist.`);
    return found;
  };
  const company = (job) => item(demo.boards, job.board).company;
  const jobUrl = (job) => `https://jobs.${job.board}.example/${job.key}`;
  const description = (job) => job.description.join("\n");

  const applications = demo.applications.map((application) => {
    const job = application.job && item(demo.jobs, application.job);
    const applied = application.history.find(({ status }) => status === "applied");
    return {
      id: id("application", application.key),
      user_id: USER_ID,
      job_id: job ? id("job", job.key) : null,
      company: job ? company(job) : application.company,
      role_title: job ? job.title : application.role_title,
      job_url: job ? jobUrl(job) : null,
      status: application.history.at(-1).status,
      notes: application.notes,
      applied_date: applied ? localDate(daysAgo(applied.days_ago)) : null,
      created_at: daysAgo(application.history[0].days_ago),
      updated_at: daysAgo(application.history.at(-1).days_ago),
    };
  });

  return {
    users: [
      {
        id: USER_ID,
        name: demo.user.name,
        email: demo.user.email,
        password_hash: passwordHash,
        created_at: daysAgo(demo.resume.days_ago),
      },
    ],
    resumes: [
      {
        id: RESUME_ID,
        user_id: USER_ID,
        file_name: demo.resume.file_name,
        raw_text: demo.resume.text.join("\n"),
        is_active: true,
        created_at: daysAgo(demo.resume.days_ago),
      },
    ],
    job_boards: demo.boards.map((board) => ({
      id: id("board", board.key),
      source: board.source,
      token: board.token,
      company: board.company,
      last_synced_at: daysAgo(0),
    })),
    // Paused, because the companies don't exist: a scheduled sync would fail on them every time.
    tracked_boards: demo.boards.map((board) => ({
      user_id: USER_ID,
      board_id: id("board", board.key),
      is_paused: true,
    })),
    jobs: demo.jobs.map((job) => ({
      id: id("job", job.key),
      external_id: `roleradar-demo-${job.key}`,
      source: item(demo.boards, job.board).source,
      board_id: id("board", job.board),
      title: job.title,
      company: company(job),
      department: job.department,
      location: job.location,
      remote: job.remote,
      description: description(job),
      url: jobUrl(job),
      ...scores.postings[job.key],
      posted_at: daysAgo(job.days_ago),
      closed_at: job.closed_days_ago === null ? null : daysAgo(job.closed_days_ago),
      created_at: daysAgo(job.days_ago),
    })),
    job_matches: demo.jobs.map((job) => {
      // Null for a posting that names no skills.
      const result = scores.jobs[job.key];
      return {
        id: id("match", job.key),
        user_id: USER_ID,
        job_id: id("job", job.key),
        resume_id: RESUME_ID,
        score: result?.score ?? null,
        few_skills: result?.few_skills ?? false,
        missing_skills: tx.json(result?.missing_skills ?? []),
        job_version: 1,
        scoring_version: scores.scoring_version,
      };
    }),
    applications,
    application_events: demo.applications.flatMap((application) =>
      application.history.map(({ status, days_ago }, index) => ({
        id: id("event", `${application.key}:${index}`),
        application_id: id("application", application.key),
        from_status: application.history[index - 1]?.status ?? null,
        to_status: status,
        created_at: daysAgo(days_ago),
      })),
    ),
    match_reports: demo.reports.map((report) => {
      const job = item(demo.jobs, report.job);
      return {
        id: id("report", report.key),
        user_id: USER_ID,
        resume_id: RESUME_ID,
        application_id: id("application", item(demo.applications, report.application).key),
        job_title: job.title,
        job_description: description(job),
        score: scores.jobs[job.key].score,
        breakdown: tx.json(scores.breakdowns[report.key]),
        scoring_version: scores.scoring_version,
        created_at: daysAgo(report.days_ago),
      };
    }),
    bullet_suggestions: [
      {
        id: id("suggestions", demo.suggestions.report),
        user_id: USER_ID,
        match_report_id: id("report", item(demo.reports, demo.suggestions.report).key),
        suggestions: tx.json(scores.suggestions),
        model: "demo",
        prompt_version: scores.prompt_version,
        created_at: daysAgo(demo.suggestions.days_ago),
      },
    ],
  };
}

async function main() {
  // As drizzle.config.ts does. A variable that's already set wins.
  config({ path: [here("../.env.local"), here("../.env")], quiet: true });
  const { url, hostname, options, password } = chooseTarget(
    process.env.DATABASE_URL,
    process.argv.slice(2),
    process.env.PGHOST,
  );

  const client = postgres(url, { ...options, max: 1, connect_timeout: 15, onnotice: () => {} });
  try {
    console.log(`Database: ${client.options.database} on ${hostname || "this machine"}`);
    const [{ ready }] = await client`
      SELECT to_regclass('public.bullet_suggestions') IS NOT NULL AS ready`;
    if (!ready) throw new Error("The tables are missing. Run `pnpm db:push` first.");

    const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
    const counts = await client.begin(async (tx) => {
      // Two runs at once take turns.
      await tx`SELECT pg_advisory_xact_lock(hashtext('roleradar-demo-seed'))`;
      const [other] = await tx`
        SELECT id FROM users WHERE email = ${demo.user.email} AND id <> ${USER_ID}`;
      if (other) {
        throw new Error(`Someone else's account uses ${demo.user.email}. Nothing was changed.`);
      }

      // Everything that belongs to the account or the boards is deleted with them.
      await tx`DELETE FROM users WHERE id = ${USER_ID}`;
      for (const { source, token } of demo.boards) {
        await tx`DELETE FROM job_boards WHERE source = ${source} AND token = ${token}`;
      }
      const rows = buildRows(tx, passwordHash);
      for (const [table, values] of Object.entries(rows)) {
        await tx`INSERT INTO ${tx(table)} ${tx(values)}`;
      }
      return rows;
    });

    console.log(
      `Created ${counts.job_boards.length} boards, ${counts.jobs.length} postings, ` +
        `${counts.applications.length} applications and ${counts.match_reports.length} match reports.`,
    );
    console.log(`\nLog in with:\n  Email:    ${demo.user.email}\n  Password: ${password}`);
    if (password !== LOCAL_PASSWORD) {
      console.log("\nThis password isn't saved anywhere. Seeding again makes a new one.");
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error(`Seeding failed: ${error.message}`);
  process.exitCode = 1;
});
