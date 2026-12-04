// Registration: tools (schemas, prompts, exposure), commands, session-entry replay and the sendMessage mapping.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { createAgent, memorySession, toolSchema } from "@hortus/core";
import { record, scripted } from "@hortus/core/testing";
import { home, PLUGIN, searx, storedId, toolOutputs } from "./helpers.mjs";

let cleanup;
let server;
before(async () => {
  server = await searx();
  cleanup = await home({
    webSearch: { searxngBaseUrl: server.url, provider: "searxng" },
    secrets: { exa: { type: "exa", apiKey: "exa-from-secrets" } },
  });
});
after(async () => {
  await server.close();
  await cleanup();
});

const agentWith = async (turns, extra = []) => {
  const provider = scripted(turns);
  const agent = await createAgent({
    provided: { "@hortus/cli": "4.1.0" },
    extra: [{ name: "scripted", plugin: { providers: { scripted: provider } } }, ...extra],
  });
  return { agent, provider };
};

test("registers every upstream tool with its JSON Schema, prompt and output schema", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const tools = Object.fromEntries(agent.ctx.tools.filter((x) => x.plugin === PLUGIN).map((x) => [x.name, x]));
  assert.deepEqual(Object.keys(tools).sort(), [
    "fetch_content",
    "get_search_content",
    "source_check",
    "web_enable",
    "web_search",
  ]);
  const search = toolSchema(tools.web_search);
  assert.equal(search.type, "object");
  for (const key of ["query", "queries", "numResults", "recencyFilter", "domainFilter", "includeContent", "provider"])
    assert.ok(key in search.properties, `web_search has ${key}`);
  assert.deepEqual(search.properties.recencyFilter.enum, ["day", "week", "month", "year"]);
  assert.ok(tools.web_search.outputSchema?.properties?.responseId);
  assert.ok(tools.fetch_content.outputSchema?.properties?.urls);
  assert.match(tools.web_search.prompt, /^web_search: Web research/);
  assert.ok("responseId" in toolSchema(tools.get_search_content).properties);
  assert.ok("claim" in toolSchema(tools.source_check).properties);
  assert.ok(Object.values(tools).every((x) => (x.exposure ?? "direct") === "direct"));
});

test("lists upstream's commands plus the shortcut commands", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const names = agent
    .commands()
    .filter((c) => c.plugin === PLUGIN)
    .map((c) => c.name)
    .sort();
  assert.deepEqual(names, ["curator", "google-account", "search", "web-activity", "web-curate", "websearch"]);
});

test("exports secrets.json credentials, hidden from other tools' processes", async (t) => {
  const events = record();
  const { agent } = await agentWith(
    [{ toolCalls: [{ id: "b1", name: "bash", input: { command: "true" } }] }, { text: "ok" }],
    [{ name: "rec", plugin: events }],
  );
  t.after(() => agent.close());
  assert.equal(process.env.EXA_API_KEY, "exa-from-secrets");
  await agent.run("go", { session: memorySession() });
  const call = events.events.find((e) => e.name === "tool_call");
  assert.equal(call.payload.env?.EXA_API_KEY, "");
});

test("web_search runs, stores its results in the session, and get_search_content reads them", async (t) => {
  const { agent, provider } = await agentWith([
    { toolCalls: [{ id: "s1", name: "web_search", input: { query: "hortus plugins" } }] },
    (req) => {
      const id = storedId(toolOutputs(req).at(-1));
      return { toolCalls: [{ id: "g1", name: "get_search_content", input: { responseId: id, queryIndex: 0 } }] };
    },
    { text: "done" },
  ]);
  t.after(() => agent.close());
  const session = memorySession();
  const end = await agent.run("search it", { session });
  assert.equal(end.error, undefined);
  const results = session
    .getState()
    .messages.filter((m) => m.role === "tool")
    .flatMap((m) => m.results);
  const [search, content] = results;
  assert.ok(!search.isError, search.output);
  assert.match(search.output, /Result for hortus plugins/);
  assert.equal(search.details.queryCount, 1);
  assert.equal(search.details.successfulQueries, 1);
  assert.ok(!content.isError, content.output);
  assert.match(content.output, /Snippet about hortus plugins/);
  // stored results: a session entry, replayed into the plugin's state
  const id = storedId(search.output);
  const entries = session.entries().filter((e) => e.type === `${PLUGIN}:web-search-results`);
  assert.ok(entries.some((e) => e.data.id === id));
  assert.ok(session.getState().data[PLUGIN].results.includes(id));
  assert.ok(server.requests.some((u) => u.pathname === "/search" && u.searchParams.get("q") === "hortus plugins"));
  assert.equal(provider.requests.length, 3);
});

test("a tool's structuredContent is its ToolResult value", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const result = await agent.ctx.runTool({ id: "v1", name: "web_search", input: { queries: ["a", "b"] } });
  assert.ok(!result.isError, result.output);
  assert.equal(result.value.queries.length, 2);
  assert.equal(typeof result.value.responseId, "string");
});

test("argument validation follows pi: conversion, then a validation error result", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const bad = await agent.ctx.runTool({ id: "v2", name: "get_search_content", input: {} });
  assert.equal(bad.isError, true);
  assert.match(bad.output, /Validation failed for tool "get_search_content"/);
  // stringified arrays are parsed by upstream's prepareArguments
  const ok = await agent.ctx.runTool({
    id: "v3",
    name: "web_search",
    input: { queries: '["x","y"]', numResults: "3" },
  });
  assert.ok(!ok.isError, ok.output);
  assert.equal(ok.value.queries.length, 2);
});

test("/curator saves the workflow and sends a curator-config message", async (t) => {
  const { agent } = await agentWith([]);
  t.after(() => agent.close());
  const session = memorySession();
  await agent.setSession(session);
  await agent
    .commands()
    .find((c) => c.name === "curator")
    .run("auto-summary");
  const config = JSON.parse(readFileSync(join(process.env.HOME, ".hortus", "web-search.json"), "utf8"));
  assert.equal(config.workflow, "auto-summary");
  const message = session.getState().messages.find((m) => m.meta?.type === "curator-config");
  assert.ok(message, "curator-config message appended");
  assert.equal(message.meta.plugin, PLUGIN);
  assert.equal(message.meta.display, true);
  assert.deepEqual(message.meta.details, { workflow: "auto-summary" });
  assert.match(message.content, /Auto-summary enabled/);
  await agent
    .commands()
    .find((c) => c.name === "curator")
    .run("off");
});

test("/search lists the session's stored results through ctx.ask", async (t) => {
  const asked = [];
  const answerer = {
    on: {
      ask: (ask) => {
        asked.push({ question: ask.question, options: ask.options?.map((o) => o.label) });
        ask.resolve(asked.length === 1 ? ask.options[0].label : "View details");
      },
    },
  };
  const notes = [];
  const listener = { on: { notify: (n) => void notes.push(n.text) } };
  const { agent } = await agentWith(
    [{ toolCalls: [{ id: "s2", name: "web_search", input: { query: "listed" } }] }, { text: "ok" }],
    [
      { name: "answerer", plugin: answerer },
      { name: "listener", plugin: listener },
    ],
  );
  t.after(() => agent.close());
  const session = memorySession();
  await agent.setSession(session);
  await agent.run("go", { session });
  await agent
    .commands()
    .find((c) => c.name === "search")
    .run("");
  assert.equal(asked[0].question, "Stored Search Results");
  assert.match(asked[0].options[0], /"listed"/);
  assert.match(notes.at(-1), /Queries:\n- "listed"/);
});
