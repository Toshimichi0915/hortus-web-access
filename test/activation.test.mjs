// web_enable (toolActivation "dynamic"): a fresh session declares only the loader; calling it declares the web tools
// from the next request on, and the session remembers it on resume.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createAgent, newSession, openSession } from "@hortus/core";
import { scripted } from "@hortus/core/testing";
import { home, PLUGIN, searx } from "./helpers.mjs";

let cleanup;
let server;
before(async () => {
  server = await searx();
  cleanup = await home({ webSearch: { searxngBaseUrl: server.url, toolActivation: "dynamic" } });
});
after(async () => {
  await server.close();
  await cleanup();
});

const declared = (req) => req.tools.map((t) => t.name).filter((n) => /^(web_|fetch_|get_search|source_)/.test(n));

test("web_enable declares the web tools on the next request, and a resumed session keeps them", async (t) => {
  const provider = scripted([
    { toolCalls: [{ id: "e1", name: "web_enable", input: {} }] },
    { toolCalls: [{ id: "s1", name: "web_search", input: { query: "after enable" } }] },
    { text: "done" },
    { text: "resumed" },
  ]);
  const load = () =>
    createAgent({
      provided: { "@hortus/cli": "4.1.0" },
      extra: [{ name: "scripted", plugin: { providers: { scripted: provider } } }],
    });
  const agent = await load();
  const session = await newSession();
  await agent.setSession(session);
  await agent.run("look something up", { session });
  assert.deepEqual(declared(provider.requests[0]), ["web_enable"]);
  assert.deepEqual(declared(provider.requests[1]).sort(), [
    "fetch_content",
    "get_search_content",
    "source_check",
    "web_enable",
    "web_search",
  ]);
  const results = session
    .getState()
    .messages.filter((m) => m.role === "tool")
    .flatMap((m) => m.results);
  assert.match(results[0].output, /Enabled: web_search, source_check, fetch_content, get_search_content\./);
  assert.ok(!results[1].isError, results[1].output);
  const records = session.entries().filter((e) => e.type === `${PLUGIN}:web-tools`);
  assert.ok(records.at(-1).data.active.includes("web_search"));
  await agent.close();

  // a new agent resuming the session file: the recorded declaration is restored
  const again = await load();
  t.after(() => again.close());
  // a fresh session first resets the declaration to the loader, so what follows comes from the resumed file
  await again.setSession(await newSession(), "new");
  const resumed = await openSession(session.leafId);
  await again.setSession(resumed, "resume");
  await again.run("and again", { session: resumed });
  assert.ok(declared(provider.requests[3]).includes("web_search"));
});

test("a fresh session starts with only the loader again", async (t) => {
  const provider = scripted([{ text: "hi" }]);
  const agent = await createAgent({
    provided: { "@hortus/cli": "4.1.0" },
    extra: [{ name: "scripted", plugin: { providers: { scripted: provider } } }],
  });
  t.after(() => agent.close());
  const session = await newSession();
  await agent.setSession(session, "new");
  await agent.run("hello", { session });
  assert.deepEqual(declared(provider.requests[0]), ["web_enable"]);
});
