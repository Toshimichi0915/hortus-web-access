// The auto-summary workflow's model call (summaryModel "current": the session's model, through ctx.complete), and SSRF
// protection without `ssrf.allowRanges`.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAgent, memorySession } from "@hortus/core";
import { scripted } from "@hortus/core/testing";
import { home, searx } from "./helpers.mjs";

let cleanup;
let server;
before(async () => {
  server = await searx({ pages: { "/private": "<html><body><p>internal admin page</p></body></html>" } });
  cleanup = await home({
    webSearch: { searxngBaseUrl: server.url, workflow: "auto-summary", summaryModel: "current" },
  });
});
after(async () => {
  await server.close();
  await cleanup();
});

const agentWith = async (turns) => {
  const provider = scripted(turns);
  const agent = await createAgent({
    provided: { "@hortus/cli": "4.1.0" },
    extra: [{ name: "scripted", plugin: { providers: { scripted: provider } } }],
  });
  return { agent, provider };
};

test("auto-summary writes the summary with the session's model", async (t) => {
  let prompt;
  const { agent } = await agentWith([
    { toolCalls: [{ id: "s1", name: "web_search", input: { query: "garden tools" } }] },
    (req) => {
      prompt = req.messages[0].content;
      return { text: "Gardeners use spades and rakes. [1]" };
    },
    { text: "done" },
  ]);
  t.after(() => agent.close());
  const session = memorySession();
  await agent.run("summarize garden tools", { session });
  assert.match(prompt, /garden tools/);
  const result = session.getState().messages.filter((m) => m.role === "tool")[0].results[0];
  assert.ok(!result.isError, result.output);
  assert.equal(result.details.summary.model, "scripted/scripted");
  assert.equal(result.details.summary.fallbackUsed, false);
  assert.match(result.output, /spades and rakes/);
});

test("fetch_content refuses private addresses (SSRF protection)", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const r = await agent.ctx.runTool({ id: "p1", name: "fetch_content", input: { url: `${server.url}/private` } });
  assert.equal(r.isError, true);
  assert.doesNotMatch(r.output, /internal admin page/);
  assert.ok(!server.requests.some((u) => u.pathname === "/private"), "the private page was never requested");
});
