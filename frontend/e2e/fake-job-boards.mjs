/**
 * A stand-in for the Greenhouse and Lever APIs: `node e2e/fake-job-boards.mjs <port>`.
 *
 * Knows the Greenhouse board "stripe" and the Lever board "palantir". POST /mode/<mode> changes
 * how both reply: "normal", "changed" (Stripe's first posting is gone), "limited" or "broken".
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
    if (req.url === "/v1/boards/stripe/jobs?content=true") {
      return reply(200, { jobs: mode === "changed" ? STRIPE.slice(1) : STRIPE });
    }
    if (req.url === "/v0/postings/palantir?mode=json") return reply(200, PALANTIR);
    return reply(404, { status: 404, error: "Job not found" });
  });
}).listen(Number(process.argv[2]), "localhost");
