// pi's model registry (`ctx.modelRegistry`, `ctx.model`) on top of hortus's providers.
//
// Upstream finds models and credentials through pi's registry: summaries, page answers and query rewrites call a model
// (`streamSimple`), and OpenAI/xAI/Kimi search reuse a provider's login (`getApiKeyAndHeaders`). Here every
// secrets.json entry is a pi "provider", its models are what `ctx.listModels()` lists for it (plus the session's own),
// model calls go through `ctx.complete`, and credentials come from `ctx.secrets.get(entry)` (so OAuth entries refresh).
import type { AssistantMessage, Ctx, Effort, Image, Message } from "@hortus/core";
import { loadSecrets } from "@hortus/core";

/** The secrets.json entry a model belongs to (its `provider` may be a pi alias of it). */
export const ENTRY = Symbol.for("hortus-web-access.entry");

/** The fields of pi's `Model` upstream reads. */
export interface PiModel {
  id: string;
  name: string;
  provider: string;
  api: string;
  baseUrl: string;
  input: ("text" | "image")[];
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  /** pi's per-model thinking levels; upstream clamps requested levels to the ones this map doesn't null out */
  thinkingLevelMap?: Partial<Record<"off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max", string | null>>;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  [ENTRY]: string;
}

interface EntryInfo {
  name: string;
  type: string;
  endpoint?: string;
  oauth: boolean;
  /** the pi provider name upstream looks for (`openai`, `openai-codex`, `xai`, `kimi-coding`, ...) */
  label: string;
}

/** pi provider names upstream refers to by name; an entry named like one of them keeps its name. */
const PI_PROVIDERS = new Set([
  "anthropic",
  "openai",
  "openai-codex",
  "azure-openai-responses",
  "google",
  "xai",
  "kimi-coding",
  "kimi-code",
  "deepseek",
  "mistral",
  "openrouter",
  "cloudflare-workers-ai",
  "cloudflare-ai-gateway",
]);

const DEFAULT_BASE: Record<string, string> = {
  anthropic: "https://api.anthropic.com",
  openai: "https://api.openai.com/v1",
  "openai-responses": "https://api.openai.com/v1",
};

const API_OF: Record<string, string> = {
  anthropic: "anthropic-messages",
  openai: "openai-completions",
  "openai-responses": "openai-responses",
};

/** The pi provider an entry stands for: its own name when pi knows it, else guessed from its endpoint and type. */
export function piProviderOf(name: string, type: string, endpoint?: string): string {
  if (PI_PROVIDERS.has(name)) return name;
  let host = "";
  let path = "";
  try {
    const url = new URL(endpoint ?? DEFAULT_BASE[type] ?? "");
    host = url.hostname;
    path = url.pathname;
  } catch {
    // no endpoint: fall through to the type
  }
  if (host === "chatgpt.com" && path.includes("codex")) return "openai-codex";
  if (host === "api.openai.com") return "openai";
  if (host === "api.anthropic.com") return "anthropic";
  if (host === "api.x.ai") return "xai";
  if (host === "api.kimi.com" || type === "kimi") return "kimi-coding";
  if (host === "api.deepseek.com") return "deepseek";
  if (host === "api.mistral.ai") return "mistral";
  if (host === "openrouter.ai") return "openrouter";
  return name;
}

const isOauth = (e: Record<string, unknown>) =>
  ["refreshToken", "refresh", "refresh_token", "oauth", "expires", "expiresAt"].some((k) => e[k] !== undefined);

/** The `ctx` a registry calls through: a tool's, a command's or a handler's. */
export type RegistryCtx = Pick<Ctx, "secrets" | "complete" | "listModels" | "resolve" | "state">;

interface ModelCache {
  at: number;
  models: { provider: string; id: string }[];
}

const LIST_TTL_MS = 5 * 60_000;
const LIST_TIMEOUT_MS = 8_000;

/** `ctx.listModels()`, cached per agent for a few minutes (each listing may call every provider's API). */
async function listedModels(ctx: RegistryCtx): Promise<{ provider: string; id: string }[]> {
  const cache = ctx.state.models as ModelCache | undefined;
  if (cache && Date.now() - cache.at < LIST_TTL_MS) return cache.models;
  let models: { provider: string; id: string }[] = [];
  try {
    models = await Promise.race([
      ctx.listModels(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), LIST_TIMEOUT_MS).unref()),
    ]);
  } catch {
    models = cache?.models ?? [];
  }
  ctx.state.models = { at: Date.now(), models } satisfies ModelCache;
  return models;
}

/** pi's `ThinkingLevel` as a hortus effort. */
export function effortOf(level: unknown): Effort | undefined {
  if (level === "minimal") return "low";
  if (
    level === "off" ||
    level === "low" ||
    level === "medium" ||
    level === "high" ||
    level === "xhigh" ||
    level === "max"
  )
    return level;
  return undefined;
}

interface PiContent {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** pi messages (`{ role, content: string | parts[] }`) as hortus messages. */
export function toHortusMessages(messages: readonly { role: string; content: unknown }[]): Message[] {
  return messages.map((m): Message => {
    const parts: PiContent[] =
      typeof m.content === "string" ? [{ type: "text", text: m.content }] : ((m.content as PiContent[]) ?? []);
    const text = parts
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("\n");
    if (m.role === "assistant") return { role: "assistant", text, toolCalls: [] };
    const images = parts
      .filter((p) => p.type === "image" && typeof p.data === "string")
      .map(
        (p): Image => ({
          type: "image",
          mediaType: (p.mimeType ?? "image/png") as Image["mediaType"],
          data: p.data ?? "",
        }),
      );
    return { role: "user", content: text, ...(images.length ? { images } : {}) };
  });
}

/** A hortus reply as pi's `AssistantMessage`. */
export function toPiAssistant(reply: AssistantMessage, model: PiModel) {
  const u = reply.usage;
  return {
    role: "assistant" as const,
    content: reply.text ? [{ type: "text" as const, text: reply.text }] : [],
    api: model.api,
    provider: model.provider,
    model: model.id,
    stopReason: "stop" as const,
    timestamp: Date.now(),
    usage: {
      input: u?.input ?? 0,
      output: u?.output ?? 0,
      cacheRead: u?.cacheRead ?? 0,
      cacheWrite: u?.cacheWrite ?? 0,
      totalTokens: (u?.input ?? 0) + (u?.output ?? 0) + (u?.cacheRead ?? 0) + (u?.cacheWrite ?? 0),
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: u?.cost ?? 0 },
    },
  };
}

export interface PiModelRegistry {
  getAll(): PiModel[];
  getAvailable(): PiModel[];
  find(provider: string, id: string): PiModel | undefined;
  isUsingOAuth(model: { provider: string }): boolean;
  getApiKeyAndHeaders(model: {
    provider: string;
  }): Promise<
    { ok: true; apiKey?: string; headers?: Record<string, string>; baseUrl?: string } | { ok: false; error: string }
  >;
  getProviderAuth(
    name: string,
  ): Promise<{ auth: { apiKey?: string; baseUrl?: string }; env?: Record<string, string | undefined> } | undefined>;
  streamSimple(
    model: PiModel,
    context: { systemPrompt?: string; messages: { role: string; content: unknown }[] },
    options?: { signal?: AbortSignal; maxTokens?: number; reasoning?: unknown; temperature?: number },
  ): { result(): Promise<ReturnType<typeof toPiAssistant>> };
}

export interface RegistrySnapshot {
  registry: PiModelRegistry;
  /** the model a run on the ctx's session uses (pi's `ctx.model`), if one resolves */
  model?: PiModel;
}

/** A pi model registry over the ctx's providers, and the session's current model. */
export async function buildRegistry(ctx: RegistryCtx): Promise<RegistrySnapshot> {
  let secrets: Record<string, Record<string, unknown> | undefined> = {};
  try {
    secrets = (await loadSecrets()) as typeof secrets;
  } catch {
    // an invalid secrets.json: no providers
  }
  const entries = new Map<string, EntryInfo>();
  for (const [name, e] of Object.entries(secrets)) {
    if (!e || typeof e.type !== "string") continue;
    const endpoint = typeof e.endpoint === "string" ? e.endpoint : undefined;
    entries.set(name, { name, type: e.type, endpoint, oauth: isOauth(e), label: piProviderOf(name, e.type, endpoint) });
  }
  // a label two entries share would be ambiguous: those keep their own names
  const labels = new Map<string, number>();
  for (const e of entries.values()) labels.set(e.label, (labels.get(e.label) ?? 0) + 1);
  for (const e of entries.values()) if ((labels.get(e.label) ?? 0) > 1 && e.label !== e.name) e.label = e.name;

  const make = (
    entry: EntryInfo,
    id: string,
    info?: { contextWindow?: number; maxOutput?: number; images?: boolean },
  ) =>
    ({
      id,
      name: id,
      provider: entry.label,
      api: API_OF[entry.type] ?? entry.type,
      baseUrl: entry.endpoint ?? DEFAULT_BASE[entry.type] ?? "",
      input: info?.images === false ? ["text"] : ["text", "image"],
      contextWindow: info?.contextWindow ?? 0,
      maxTokens: info?.maxOutput ?? 0,
      // upstream clamps thinking levels itself (summary-review.ts `resolveThinkingLevel`); hortus fits the effort to the
      // model per request (`fitEffort`), so every level is declared available and passes through unchanged
      reasoning: true,
      thinkingLevelMap: { xhigh: "xhigh", max: "max" },
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      [ENTRY]: entry.name,
    }) satisfies PiModel;

  let current: PiModel | undefined;
  try {
    const r = await ctx.resolve();
    const entry = entries.get(r.provider) ?? {
      name: r.provider,
      type: r.type,
      endpoint: r.endpoint,
      oauth: false,
      label: piProviderOf(r.provider, r.type, r.endpoint),
    };
    current = make(entry, r.model, r.info);
  } catch {
    // no provider or model configured: no current model, as in pi without one
  }

  const all: PiModel[] = [];
  const seen = new Set<string>();
  const add = (m: PiModel) => {
    const key = `${m[ENTRY]}\0${m.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    all.push(m);
  };
  if (current) add(current);
  for (const m of await listedModels(ctx)) {
    const entry = entries.get(m.provider);
    if (entry) add(make(entry, m.id));
  }
  // providers whose models aren't listed (Kimi's coding endpoint, a failed listing) still offer their login
  for (const entry of entries.values())
    if (API_OF[entry.type] || entry.label.startsWith("kimi"))
      if (!all.some((m) => m[ENTRY] === entry.name))
        add(make(entry, entry.label.startsWith("kimi") ? "kimi-for-coding" : "default"));

  const entryOf = (provider: string) =>
    entries.get(provider) ?? [...entries.values()].find((e) => e.label === provider);

  const registry: PiModelRegistry = {
    getAll: () => all,
    getAvailable: () => all,
    find(provider, id) {
      const found = all.find((m) => (m.provider === provider || m[ENTRY] === provider) && m.id === id);
      if (found) return found;
      const entry = entryOf(provider);
      return entry ? make(entry, id) : undefined;
    },
    isUsingOAuth: (model) => {
      const name = (model as Partial<PiModel>)[ENTRY] ?? model.provider;
      return entryOf(name)?.oauth === true;
    },
    async getApiKeyAndHeaders(model) {
      const name = (model as Partial<PiModel>)[ENTRY] ?? entryOf(model.provider)?.name ?? model.provider;
      let secret: Record<string, unknown> | undefined;
      try {
        secret = (await ctx.secrets.get(name)) as Record<string, unknown> | undefined;
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
      if (!secret) return { ok: false, error: `no secrets.json entry ${name}` };
      const apiKey = [secret.apiKey, secret.accessToken, secret.access_token, secret.token].find(
        (v): v is string => typeof v === "string" && v !== "",
      );
      const headers =
        secret.headers && typeof secret.headers === "object" ? (secret.headers as Record<string, string>) : {};
      return {
        ok: true,
        ...(apiKey ? { apiKey } : {}),
        headers,
        ...(typeof secret.endpoint === "string" ? { baseUrl: secret.endpoint } : {}),
      };
    },
    async getProviderAuth(name) {
      // a pi provider name (`deepseek`) may label an entry named otherwise
      const entryName = entryOf(name)?.name ?? name;
      const secret = (await ctx.secrets.get(entryName).catch(() => undefined)) as Record<string, unknown> | undefined;
      const str = (v: unknown) => (typeof v === "string" && v !== "" ? v : undefined);
      const env = (secret?.env && typeof secret.env === "object" ? secret.env : {}) as Record<string, string>;
      if (name === "cloudflare-workers-ai") {
        const apiKey = str(secret?.apiKey) ?? process.env.CLOUDFLARE_API_KEY;
        const accountId = str(secret?.accountId) ?? env.CLOUDFLARE_ACCOUNT_ID ?? process.env.CLOUDFLARE_ACCOUNT_ID;
        if (!apiKey && !accountId) return undefined;
        return { auth: { apiKey }, env: { ...env, CLOUDFLARE_ACCOUNT_ID: accountId } };
      }
      if (name === "cloudflare-ai-gateway") {
        const gatewayId = str(secret?.gatewayId) ?? env.CLOUDFLARE_GATEWAY_ID;
        return secret || gatewayId
          ? { auth: { apiKey: str(secret?.apiKey) }, env: { ...env, CLOUDFLARE_GATEWAY_ID: gatewayId } }
          : undefined;
      }
      // the endpoint goes along, so upstream can refuse to send a key to another host (DeepSeek checks it)
      const baseUrl = str(secret?.endpoint);
      return secret ? { auth: { apiKey: str(secret.apiKey), ...(baseUrl ? { baseUrl } : {}) }, env } : undefined;
    },
    streamSimple(model, context, options = {}) {
      return {
        result: async () => {
          const reply = await ctx.complete({
            provider: model[ENTRY] ?? entryOf(model.provider)?.name ?? model.provider,
            model: model.id,
            ...(context.systemPrompt ? { system: context.systemPrompt } : {}),
            messages: toHortusMessages(context.messages),
            ...(options.maxTokens ? { maxTokens: options.maxTokens } : {}),
            ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
            ...(effortOf(options.reasoning) ? { effort: effortOf(options.reasoning) } : {}),
            ...(options.signal ? { signal: options.signal } : {}),
          });
          return toPiAssistant(reply, model);
        },
      };
    },
  };
  return { registry, model: current };
}
