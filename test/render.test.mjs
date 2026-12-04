// The TUI side: upstream's renderCall/renderResult as tool blocks (collapsed, expanded, partial, error), the message
// renderers, the activity widget, and a whole TUI run drawn with renderApp.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { renderApp, startCli } from "@hortus/cli/testing";
import { scripted, until } from "@hortus/core/testing";
import { home, PLUGIN, searx } from "./helpers.mjs";

let cleanup;
let server;
let plugin;
let host;
before(async () => {
  server = await searx();
  cleanup = await home({ webSearch: { searxngBaseUrl: server.url, provider: "searxng" } });
  ({ default: plugin, host } = await import("../dist/index.js"));
});
after(async () => {
  await server.close();
  await cleanup();
});

const view = (name, input, rest = {}) => ({ call: { id: "c1", name, input }, width: 80, ...rest });
const text = (name, v) => {
  const r = plugin.cli.tools[name];
  return r.text(v, () => "");
};

test("web_search: the call, a partial progress bar, then collapsed and expanded results", () => {
  assert.equal(text("web_search", view("web_search", { query: "ink renderers" })), 'search "ink renderers"');
  const partial = text(
    "web_search",
    view(
      "web_search",
      { queries: ["a", "b"] },
      {
        details: {
          "hortus-web-access:partial": true,
          content: [],
          details: { phase: "searching", progress: 0.5, currentQuery: "b" },
        },
      },
    ),
  );
  assert.match(partial, /search 2 queries\n {2}"a"\n {2}"b"\n.*\[█████░░░░░\] b/);
  const output = "Gardening answer line\nmore\nlines";
  const details = { queryCount: 1, successfulQueries: 1, totalResults: 4 };
  const done = (expanded) =>
    text("web_search", view("web_search", { query: "q" }, { result: { id: "c1", output }, details, expanded }));
  assert.match(done(false), /4 sources\n {1}Gardening answer line/);
  assert.match(done(false), /ctrl\+o to expand/);
  assert.match(done(true), /4 sources\nGardening answer line\nmore\nlines/);
});

test("an error result shows upstream's error plan; one upstream didn't make shows its text", () => {
  const err = text(
    "fetch_content",
    view(
      "fetch_content",
      { url: "https://x.test" },
      { result: { id: "c1", output: "x", isError: true }, details: { error: "HTTP 404" } },
    ),
  );
  assert.match(err, /fetch https:\/\/x\.test\n.*HTTP 404/s);
  const blocked = text(
    "web_search",
    view("web_search", { query: "q" }, { result: { id: "c1", output: "Blocked by guard: no", isError: true } }),
  );
  assert.match(blocked, /Blocked by guard: no/);
});

test("get_search_content and source_check calls", () => {
  assert.equal(
    text("get_search_content", view("get_search_content", { responseId: "abcdef123", findText: ["x", "y"] })),
    "get_content find 2",
  );
  assert.ok(plugin.cli.tools.fetch_content);
  assert.equal(plugin.cli.tools.web_enable, undefined);
});

test("message renderers: header and text; session entries draw nothing", () => {
  const r = plugin.cli.entries[`${PLUGIN}:web-search-content-ready`];
  const entry = {
    id: 1,
    kind: `${PLUGIN}:web-search-content-ready`,
    text: "Content fetched for 2/2 URLs [x].",
    meta: { plugin: PLUGIN, type: "web-search-content-ready" },
  };
  assert.equal(
    r.text({ entry, width: 80 }, () => ""),
    "◆ web content ready\nContent fetched for 2/2 URLs [x].",
  );
  const results = plugin.cli.entries[`${PLUGIN}:web-search-results`];
  assert.equal(
    results.text({ entry: { id: 2, kind: "k", text: "", data: { id: "r" } }, width: 80 }, () => ""),
    "",
  );
  for (const type of ["web-search-error", "web-search-results", "curator-config", "google-account"])
    assert.ok(plugin.cli.entries[`${PLUGIN}:${type}`], type);
});

test("the TUI draws a web_search block and the activity widget", async (t) => {
  const provider = scripted([
    { toolCalls: [{ id: "s1", name: "web_search", input: { query: "tui search" } }] },
    { text: "found it" },
  ]);
  const cli = await startCli({ extra: [{ name: "scripted", plugin: { providers: { scripted: provider } } }] });
  t.after(() => cli.close());
  const ui = renderApp(cli, { columns: 100, rows: 40 });
  t.after(() => ui.app.unmount());
  await cli.submit("go");
  await until(() => ui.screen().includes("found it"), 10_000);
  const screen = ui.screen();
  assert.match(screen, /search "tui search"/);
  assert.match(screen, /2 sources/);
  // Ctrl+Shift+W (sent as Ctrl+W by terminals without extended keys) toggles the activity widget
  ui.keys("\x17");
  await until(() => ui.screen().includes("Web Search Activity"), 5_000);
  assert.match(ui.screen(), /Rate: \d+\/\d+/);
  ui.keys("\x17");
  await until(() => !ui.screen().includes("Web Search Activity"), 5_000);
  assert.equal(host.widgets.size, 0);
});
