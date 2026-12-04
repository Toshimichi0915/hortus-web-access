// Where the vendored pi-web-access reads `web-search.json` from, and the credentials hortus can supply to it.
//
// Upstream reads `~/.pi/agent/web-search.json` (or `$PI_CODING_AGENT_DIR`, `$XDG_CONFIG_HOME/pi`). Under hortus the
// config lives in `~/.hortus/web-search.json` (`$HORTUS_HOME` respected); an existing pi config is used until a hortus
// one exists, so users migrating from pi keep their setup. `PI_CODING_AGENT_DIR` still wins when set explicitly.
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Ctx } from "@hortus/core";
import { hortusDir } from "./hortus-dir.ts";
import { getWebSearchConfigDir, setWebSearchConfigDir } from "../upstream/utils.ts";

export const CONFIG_FILE = "web-search.json";

/** The directory `web-search.json` is read from and written to (see the file comment). */
export function resolveConfigDir(): string {
  if (process.env.PI_CODING_AGENT_DIR) return process.env.PI_CODING_AGENT_DIR;
  const hortus = hortusDir();
  if (existsSync(join(hortus, CONFIG_FILE))) return hortus;
  // upstream's own lookup (pi's agent dir, XDG, legacy ~/.pi) finds an existing pi config
  setWebSearchConfigDir(undefined);
  const pi = getWebSearchConfigDir();
  if (existsSync(join(pi, CONFIG_FILE))) return pi;
  return hortus;
}

/**
 * Points the vendored modules at the config directory. Must run before they are evaluated: many of them compute their
 * config path at module load, so `src/index.ts` imports this module first.
 */
export function applyConfigDir(): string {
  const dir = resolveConfigDir();
  setWebSearchConfigDir(dir);
  return dir;
}

applyConfigDir();

/**
 * secrets.json entry types this plugin reads, mapped to the environment variable upstream reads for them. An entry
 * `{ "exa": { "type": "exa", "apiKey": "..." } }` works like `EXA_API_KEY=...`. A `web-access` entry may carry any
 * variables in `env`: `{ "type": "web-access", "env": { "TAVILY_API_KEY": "..." } }`.
 */
export const SECRET_ENV: Record<string, string> = {
  anysearch: "ANYSEARCH_API_KEY",
  baizhi: "BAIZHI_API_KEY",
  bocha: "BOCHA_API_KEY",
  brave: "BRAVE_API_KEY",
  brightdata: "BRIGHTDATA_API_KEY",
  ceramic: "CERAMIC_API_KEY",
  cloudflare: "CLOUDFLARE_API_KEY",
  crawl4ai: "CRAWL4AI_API_TOKEN",
  datalab: "DATALAB_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  degoog: "DEGOOG_API_KEY",
  exa: "EXA_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY",
  gemini: "GEMINI_API_KEY",
  jina: "JINA_API_KEY",
  kagi: "KAGI_API_KEY",
  keenable: "KEENABLE_API_KEY",
  linkup: "LINKUP_API_KEY",
  mistral: "MISTRAL_API_KEY",
  ninerouter: "NINEROUTER_API_KEY",
  ollama: "OLLAMA_API_KEY",
  parallel: "PARALLEL_API_KEY",
  perplexity: "PERPLEXITY_API_KEY",
  querit: "QUERIT_API_KEY",
  searchinfinity: "SEARCHINFINITY_API_KEY",
  tabstack: "TABSTACK_API_KEY",
  tavily: "TAVILY_API_KEY",
  tinyfish: "TINYFISH_API_KEY",
  valyu: "VALYU_API_KEY",
  xai: "XAI_API_KEY",
  you: "YDC_API_KEY",
  zai: "ZAI_API_KEY",
};

/** Variables this plugin put into `process.env` from secrets.json: hidden from processes tools start (see index.ts). */
export const injectedEnv = new Set<string>();

/**
 * Copies credentials from secrets.json into `process.env` for the vendored modules, which read environment variables.
 * Variables already set win (as upstream's env takes precedence over nothing). Returns the names it set.
 */
export async function injectSecrets(ctx: Pick<Ctx, "secrets">): Promise<string[]> {
  const set: string[] = [];
  const put = (name: string, value: unknown) => {
    if (typeof value !== "string" || value === "" || process.env[name] !== undefined) return;
    process.env[name] = value;
    injectedEnv.add(name);
    set.push(name);
  };
  for (const [type, variable] of Object.entries(SECRET_ENV)) {
    let found: Awaited<ReturnType<Ctx["secrets"]["find"]>>;
    try {
      found = await ctx.secrets.find(type);
    } catch {
      continue;
    }
    for (const { entry } of found) put(variable, entry.apiKey);
  }
  try {
    for (const { entry } of await ctx.secrets.find("web-access")) {
      const env = (entry as { env?: unknown }).env;
      if (env && typeof env === "object") for (const [name, value] of Object.entries(env)) put(name, value);
    }
  } catch {
    // an unreadable secrets.json leaves the environment as it is
  }
  return set;
}
