# hortus-web-access

Web search, page fetching, GitHub, PDF, YouTube and local video tools for [hortus](https://github.com/Toshimichi0915/hortus):
a port of [pi-web-access](https://github.com/nicobailon/pi-web-access) (v0.49.0, MIT) by Nico Bailon.

Upstream's code is vendored nearly unchanged in `upstream/` and runs on hortus through an adapter in `src/` that
implements the parts of pi's extension API it uses. Upstream's own documentation (`upstream/README.md`, `upstream/docs/`)
applies to every tool option and config key; this README covers what is different under hortus.

## Install

Requires Node.js 22.19 or newer and hortus with `@hortus/cli` 4.x.

```sh
git clone https://github.com/toshimichi0915/hortus-web-access ~/.hortus/plugins/web-access
cd ~/.hortus/plugins/web-access
npm ci
npm run build
```

hortus loads it at its next start (`hortus.json`: name `web-access`, entrypoint `dist/index.js`). Install it in a
directory named anything you like, but keep the manifest's name `web-access`: the TUI's message renderers are keyed by
that name.

To update: `git pull && npm ci && npm run build`.

## Configure

Configuration is upstream's `web-search.json`, read from:

1. `$PI_CODING_AGENT_DIR/web-search.json`, when that variable is set;
2. `~/.hortus/web-search.json` (`$HORTUS_HOME` respected);
3. otherwise an existing pi config (`~/.pi/agent/web-search.json`, `$XDG_CONFIG_HOME/pi/`, `~/.pi/`), so a pi setup keeps
   working. Commands that save settings (`/curator`, provider picks) write to the file that was found.

Every key and environment variable upstream documents works the same, for example:

```json
{
  "provider": "exa",
  "workflow": "none",
  "summaryModel": "current",
  "toolActivation": "auto"
}
```

### Credentials

API keys can come from (first match wins):

- the environment variables upstream reads (`EXA_API_KEY`, `BRAVE_API_KEY`, `TAVILY_API_KEY`, ...);
- keys in `web-search.json` (`exaApiKey`, ...), including upstream's `!command` / `$VAR` credential sources;
- hortus's `~/.hortus/secrets.json`. An entry whose `type` names a provider sets that provider's key, and a
  `web-access` entry can set any variables:

  ```json
  {
    "exa": { "type": "exa", "apiKey": "..." },
    "brave": { "type": "brave", "apiKey": "..." },
    "web": { "type": "web-access", "env": { "TAVILY_API_KEY": "...", "SEARXNG_BASE_URL": "https://search.example" } }
  }
  ```

  Types: `anysearch baizhi bocha brave brightdata ceramic cloudflare crawl4ai datalab deepseek degoog exa firecrawl
  gemini jina kagi keenable linkup mistral ninerouter ollama parallel perplexity querit searchinfinity tabstack tavily
  tinyfish valyu xai you zai`. Keys loaded this way are blanked out of the environment of processes other tools start
  (`bash`), so they don't leak into commands the model runs.

### Logins pi used to provide

Upstream reuses pi's model logins. Here those come from hortus's provider entries in `secrets.json`:

| Feature | pi | hortus |
| --- | --- | --- |
| OpenAI web search with your ChatGPT/Codex login or OpenAI key | `/login`, `openai-codex` | an `openai` / `openai-responses` entry (named `openai`, or pointing at `api.openai.com`; `chatgpt.com/backend-api/codex` endpoints count as `openai-codex`) |
| xAI search with your Grok login | `xai` provider | an entry named `xai` or with endpoint `https://api.x.ai/...` |
| DeepSeek search and fetch with your DeepSeek login | `/login deepseek` | an entry named `deepseek` or with endpoint `https://api.deepseek.com/...` (a `deepseek`-type entry's key also works as `DEEPSEEK_API_KEY`) |
| Kimi search | `/login kimi-coding` | an entry with `"type": "kimi"` (or named `kimi-coding`) and `apiKey` |
| Summaries, answer mode, query rewrite (`summaryModel`, `fetch.answerModel`, `queryRewriteModel`) | pi's model registry | `ctx.complete` on any configured provider. Write models as `<secrets.json entry>/<model id>`, or `current` for the session's model |
| Extract mode (Cloudflare Workers AI) | pi's `cloudflare-workers-ai` provider | a `cloudflare-workers-ai` entry with `apiKey` and `accountId` (or `CLOUDFLARE_API_KEY` / `CLOUDFLARE_ACCOUNT_ID`) |

Unchanged: Gemini API keys and ADC (`gcloud auth application-default login`), Gemini Web via Chrome/Firefox cookies
(asked through hortus's dialogs), the `gh` CLI for GitHub, `ffmpeg` / `yt-dlp` for video, `curl-impersonate`.

## Features

| Feature | Status |
| --- | --- |
| `web_search`: every provider, `all`, provider lists, routing and fallbacks, recency and domain filters, `includeContent` | Ported |
| `web_search`: custom search providers (`customSearchProviders`), `objective`, `exaSearchType` | Ported |
| `fetch_content`: readable / raw / answer / extract modes, GitHub repos, PRs and issues, YouTube, PDFs (also local files and `file://`), local video and frames, custom page readers (`customFetchProviders`), images, RSC pages, hosted fallbacks, `authFetch` profiles, proxies | Ported |
| `get_search_content`: `responseId`, paging, `findText` | Ported; stored results survive restarts (session entries replayed on resume) |
| `source_check` | Ported |
| `web_enable`, `toolActivation` `auto` / `dynamic` / `eager` / `none`, `toolExposure: "deferred"` | Adapted: hortus run tool lists; `deferred` = hortus `codemode` exposure. See differences |
| Summary-review curator (browser page, SSE, add/rewrite searches, summary drafts), `auto-summary` | Ported (browser opens with `xdg-open` / `open` / `start`; Glimpse on macOS when installed) |
| `/websearch`, `/curator`, `/search`, `/google-account` (and `commands.<name>.enabled`) | Ported; dialogs use hortus asks |
| Shortcuts `ctrl+shift+s` (open the curator), `ctrl+shift+w` (activity monitor), `shortcuts` config | Ported via `cli.keys`; also `/web-curate` and `/web-activity` for terminals that can't send them |
| Activity monitor widget | Ported (above the prompt) |
| Tool renderers (collapsed, Ctrl+O expanded, live progress, error diagnostics) | Ported: upstream's pi-tui renderers drawn in Ink with hortus theme colors |
| Messages (`web-search-content-ready`, `web-search-error`, `web-search-results`, `curator-config`, `google-account`) | Ported, with renderers |
| `toolNames` renames, retrieval-only mode, SSRF protection (`ssrf.allowRanges`) | Ported |
| Tool usage accounting (answer mode, summaries) | Ported (`ToolResult.usage`) |
| Upgrade notice | Ported (state in `~/.hortus/web-access/`) |
| Standalone MCP server | Ported as `dist/mcp-cli.js` (bin `hortus-web-access-mcp`) |
| Off-topic judge (`searchRouting.offTopicModel`) | Limited: not available, see below |

### Using the MCP server

The bin serves the same tools over MCP stdio, outside hortus. To use it from another agent, or in hortus instead of the
plugin, add it to `~/.hortus/mcp.json`:

```json
{ "mcpServers": { "web": { "command": "node", "args": ["/home/you/.hortus/plugins/web-access/dist/mcp-cli.js"] } } }
```

## Differences from pi

- **Off-topic judge:** needs pi's classifier models (`findOfType` / `classify`), which hortus doesn't have. Each check
  reports a failure in the activity log and keeps the response, as upstream does on pi versions without classifiers.
- **Model scope:** hortus has no `--models` / `enabledModels`, so every configured model is allowed for summaries and
  answers.
- **Tool activation:** hortus doesn't report pi's mid-conversation tool-change capabilities, so `toolActivation: "auto"`
  declares the web tools from the start on new sessions. `dynamic` works as in pi: only `web_enable` at first, the web
  tools from the next request after it is called, remembered in the session. pi's `model_select` and `session_tree`
  events have no hortus equivalent: switching the model before the first message doesn't re-decide.
- **Images** are resized with Photon like pi, but EXIF rotation isn't applied.
- **Summary model defaults:** with no `summaryModel` configured, upstream tries pi provider/model pairs
  (`anthropic/claude-haiku-4-5`, ...). They match secrets.json entries named like pi's providers (`anthropic`, `openai`,
  ...); name your entries that way, or set `summaryModel` (`current` uses the session's model).

## Develop

```sh
npm ci
npm run typecheck   # src/ and upstream/
npm run lint        # biome, src/ test/ scripts/
npm run build       # dist/index.js, dist/mcp-cli.js
npm test            # adapter tests (test/), then upstream's suite (upstream/test)
npm run patches:check
```

CI (typecheck, lint, build, adapter tests on Node 22 and 24; upstream's suite and `patches:check` on Node 24) is
defined in `ci/github-actions.yml`. To turn it on, move it to `.github/workflows/ci.yml` (pushing workflow files needs
a token with the `workflow` scope).

Layout:

- `upstream/`: pi-web-access at the commit in `UPSTREAM.json`, plus `patches/`. Don't edit it directly; see `SYNC.md`.
- `src/index.ts`: the hortus plugin. `src/pi-shim.ts`: pi's `ExtensionAPI` / `ExtensionContext`. `src/models.ts`: pi's
  model registry over hortus providers. `src/config.ts`: config dir and secrets. `src/render/`: Ink renderers.
  `src/shims/`: stand-ins for pi packages, wired in by `scripts/build.mjs`.
- `test/`: adapter tests (`@hortus/core/testing`, `@hortus/cli/testing`); no live network or real keys.

Upstream changes are synced by a scheduled job that commits directly to `main` (or pushes a `sync/upstream-*` branch
when checks fail); `SYNC.md` has the procedure and a log of what could not be ported.

## License

MIT. See `LICENSE`: the upstream copyright is kept for `upstream/`.
