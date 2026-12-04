// Test setup shared by the adapter tests: a temp hortus home with this plugin installed, and a local SearXNG stand-in.
//
// The vendored modules make their own HTTP requests (not through hortus's `fetch`), so search and fetch tests point them
// at a server on 127.0.0.1 through `web-search.json` instead: no live network, no real keys.
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempHome } from "@hortus/core/testing";

export const repoRoot = fileURLToPath(new URL("..", import.meta.url));
export const PLUGIN = "web-access";

/** HOME with ~/.hortus (scripted provider config), this plugin linked in, and `web-search.json` holding `webSearch`. */
export async function home({ webSearch = {}, secrets, plugins = {} } = {}) {
  const cleanup = await tempHome({
    ...(secrets ? { secrets: { scripted: { type: "scripted", apiKey: "scripted" }, ...secrets } } : {}),
    plugins: { [PLUGIN]: repoRoot, ...plugins },
  });
  const dir = join(process.env.HOME, ".hortus");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "web-search.json"), `${JSON.stringify(webSearch, null, 2)}\n`);
  return cleanup;
}

/**
 * A local server answering SearXNG's `/search?format=json` with `results`, and serving `pages` (path -> HTML) for
 * fetch_content. Records the requests it got.
 */
export async function searx({ results, pages = {} } = {}) {
  const requests = [];
  const state = { results };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    requests.push(url);
    if (url.pathname === "/search") {
      const q = url.searchParams.get("q") ?? "";
      const body = state.results ?? [
        { title: `Result for ${q}`, url: "https://example.com/a", content: `Snippet about ${q}` },
        { title: "Second result", url: "https://example.org/b", content: "Another snippet" },
      ];
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ query: q, results: body }));
      return;
    }
    const page = pages[url.pathname];
    if (page !== undefined) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(page);
      return;
    }
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    set results(value) {
      state.results = value;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** The text of tool results in a request's messages, newest last. */
export const toolOutputs = (req) =>
  req.messages.filter((m) => m.role === "tool").flatMap((m) => m.results.map((r) => r.output));

/** The responseId web_search's output names for its stored results. */
export const storedId = (text) => /stored as responseId "([^"]+)"/.exec(text)?.[1];
