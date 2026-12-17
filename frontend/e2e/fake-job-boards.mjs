/**
 * A stand-in for the Greenhouse and Lever APIs: `node e2e/fake-job-boards.mjs <port>`.
 *
 * Knows the Greenhouse boards "stripe", "datadog" and "acme-robots" (not one of the popular
 * companies) and the Lever board "palantir". POST
 * /mode/<mode> changes how they reply: "normal", "changed" (Stripe's first posting is gone),
 * "stripe-down", "limited" or "broken".
 */
import { createServer } from "node:http";

const CONTENT =
  "&lt;h2&gt;About the role&lt;/h2&gt;&lt;p&gt;You will build payment services with friendly " +
  "people who care about quality, reliability and clear writing.&lt;/p&gt;" +
  "&lt;script&gt;window.hacked = true&lt;/script&gt;" +
  "&lt;ul&gt;&lt;li&gt;Python&lt;/li&gt;&lt;li&gt;PostgreSQL &amp;amp; Kubernetes&lt;/li&gt;&lt;/ul&gt;";

const greenhouse = (id, title, location) => ({
  id,
  title,
  company_name: "Stripe",
  location: { name: location },
  departments: [{ name: "Engineering" }],
  absolute_url: `https://stripe.com/jobs/${id}`,
  first_published: "2026-12-01T09:00:00-05:00",
  content: CONTENT,
});
const STRIPE = [
  greenhouse(1, "Software Engineer, New Grad", "New York"),
  greenhouse(2, "Product Designer", "Remote - US"),
];
const PALANTIR = [
  {
    id: "00000000-0000-4000-8000-000000000001",
    text: "Forward Deployed Engineer Intern",
    hostedUrl: "https://jobs.lever.co/palantir/1",
    categories: { location: "Washington, D.C.", team: "Dev", department: "Engineering" },
    createdAt: 1_790_000_000_000,
    workplaceType: "onsite",
    descriptionPlain: "Solve hard problems.",
    lists: [{ text: "Skills", content: "<li>Java</li>" }],
    additionalPlain: "",
  },
];
/** Enough for three pages in the US, plus one posting in London and one in French. */
const FRENCH =
  "&lt;p&gt;Vous allez concevoir des solutions pour nos clients avec une équipe de développeurs. " +
  "Vous travaillez en Python et vous participez à la vie de l'équipe dans nos bureaux.&lt;/p&gt;";
const DATADOG = [
  ...Array.from({ length: 60 }, (_, n) =>
    greenhouse(100 + n, `Software Engineer, New Grad ${n + 1}`, "New York, NY"),
  ),
  greenhouse(201, "Software Engineer Intern, London", "London, United Kingdom"),
  { ...greenhouse(202, "Software Engineer Intern, Paris", "Paris, France"), content: FRENCH },
].map((job) => ({ ...job, company_name: "Datadog", id: job.id + 1000 }));

const ACME = [
  { ...greenhouse(3001, "Robotics Engineer, New Grad", "Boston, MA"), company_name: "Acme Robots" },
];

let mode = "normal";

createServer((req, res) => {
  const reply = (status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(typeof body === "string" ? body : JSON.stringify(body));
  };
  req.resume().on("end", () => {
    if (req.url?.startsWith("/mode/")) {
      mode = req.url.slice("/mode/".length);
      return reply(200, { mode });
    }
    if (req.url === "/") return reply(200, { mode });
    if (mode === "limited") return reply(429, {}, { "retry-after": "120" });
    if (mode === "broken") return reply(200, "<html>Down for maintenance</html>");
    if (req.url === "/v1/boards/datadog/jobs?content=true") return reply(200, { jobs: DATADOG });
    if (req.url === "/v1/boards/acme-robots/jobs?content=true") return reply(200, { jobs: ACME });
    if (req.url === "/v1/boards/stripe/jobs?content=true") {
      if (mode === "stripe-down") return reply(500, {});
      return reply(200, { jobs: mode === "changed" ? STRIPE.slice(1) : STRIPE });
    }
    if (req.url === "/v0/postings/palantir?mode=json") return reply(200, PALANTIR);
    return reply(404, { status: 404, error: "Job not found" });
  });
}).listen(Number(process.argv[2]), "localhost");
