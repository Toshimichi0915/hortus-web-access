// The built directory plugin in a real `hortus -p` process, twice on one session: results stored by the first process
// are read back by the second (session entries replayed on resume), as after a restart.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { spawnHortus } from "@hortus/cli/testing";
import { listSessions } from "@hortus/core";
import { scriptedPlugin } from "@hortus/core/testing";
import { home, searx } from "./helpers.mjs";

// one turn, chosen from the conversation so far: both processes use the same script
const turn = `(req) => {
  const last = req.messages.at(-1);
  if (last.role === "tool") return { text: "RESULT " + last.results[0].output.replace(/\\s+/g, " ").slice(0, 300) };
  if (last.content === "search") return { toolCalls: [{ id: "s1", name: "web_search", input: { query: "smoke test" } }] };
  const earlier = req.messages.filter((m) => m.role === "tool").flatMap((m) => m.results.map((r) => r.output)).join("\\n");
  const id = /stored as responseId "([^"]+)"/.exec(earlier)?.[1];
  return { toolCalls: [{ id: "g1", name: "get_search_content", input: { responseId: id, queryIndex: 0 } }] };
}`;

let cleanup;
let server;
before(async () => {
  server = await searx();
  cleanup = await home({
    webSearch: { searxngBaseUrl: server.url, provider: "searxng" },
    plugins: { scripted: scriptedPlugin(`[${turn}, ${turn}, ${turn}, ${turn}]`) },
  });
});
after(async () => {
  await server.close();
  await cleanup();
});

test("hortus -p loads the plugin; a second process on the session reads the stored results", async (t) => {
  const first = spawnHortus(t, ["-p", "search"]);
  assert.equal(await first.exit, 0, first.stderr());
  assert.match(first.stdout(), /RESULT .*Result for smoke test/);
  const [session] = await listSessions();
  assert.ok(session, "the run was saved");

  const second = spawnHortus(t, ["-p", "--session", session.id, "read"]);
  assert.equal(await second.exit, 0, second.stderr());
  assert.match(second.stdout(), /RESULT .*Snippet about smoke test/);
  assert.doesNotMatch(second.stdout(), /not found|expired|Unknown responseId/i);
});
