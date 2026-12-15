/**
 * A stand-in for the Anthropic API: `node e2e/fake-anthropic.mjs <port>`.
 *
 * POST /v1/messages replies as the model would. POST /mode/<mode> changes how, and GET / returns
 * how many messages were requested.
 */
import { createServer } from "node:http";

const SOURCE = "Helped build a checkout service in Python and Postgres";
const REPLIES = {
  good: [
    // Invented, so the backend must drop it.
    { source: SOURCE, suggestion: "Led 40 engineers moving checkout to Kubernetes" },
    { source: SOURCE, suggestion: "Helped build a Python and PostgreSQL checkout service" },
  ],
  invented: [{ source: SOURCE, suggestion: "Led 40 engineers moving checkout to Kubernetes" }],
};

let mode = "good";
let count = 0;

createServer((req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { "content-type": "application/json", "retry-after-ms": "1" });
    res.end(JSON.stringify(body));
  };
  req.resume().on("end", () => {
    if (req.url?.startsWith("/mode/")) {
      mode = req.url.slice("/mode/".length);
      return reply(200, { mode });
    }
    if (req.method !== "POST") return reply(200, { count });

    count += 1;
    if (mode === "overloaded") {
      return reply(529, { type: "error", error: { type: "overloaded_error", message: "Busy" } });
    }
    const text = JSON.stringify({ suggestions: REPLIES[mode] });
    const body = {
      id: "msg_fake",
      type: "message",
      role: "assistant",
      model: "claude-fake",
      content: [{ type: "text", text }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 200 },
    };
    // Slow enough for a test to see the loading state.
    setTimeout(() => reply(200, body), 500);
  });
}).listen(Number(process.argv[2]), "localhost");
