// pi's ExtensionAPI and ExtensionContext over hortus, so the vendored `upstream/index.ts` runs unchanged.
//
// `PiHost.api` is the `pi` object upstream's default export registers into: tools, commands, shortcuts and event
// handlers are collected here and exposed as a hortus plugin by src/index.ts. `extensionContext(ctx)` is the `ctx`
// upstream's tools, commands and handlers get, built from the hortus ctx of the call.
import { AsyncLocalStorage } from "node:async_hooks";
import { execFile } from "node:child_process";
import type { Ctx, Image, Message, Session, Tool, ToolCtx, Usage } from "@hortus/core";
import { tool, toolResult } from "@hortus/core";
import { Value } from "typebox/value";
import * as z from "zod";
import { buildRegistry, type PiModel, type PiModelRegistry } from "./models.ts";
import { type PiTheme, piTheme } from "./render/theme.ts";

// biome-ignore lint/suspicious/noExplicitAny: pi's tool and event shapes are upstream's; the shim passes them through
type Any = any;

export interface PiContentPart {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

/** pi's `AgentToolResult`. */
export interface PiToolResult {
  content: PiContentPart[];
  details?: Record<string, unknown>;
  isError?: boolean;
  structuredContent?: unknown;
  usage?: {
    input?: number;
    output?: number;
    cacheRead?: number;
    cacheWrite?: number;
    cost?: { total?: number };
  };
}

export interface PiComponent {
  render(width: number): string[];
}

/** pi's `ToolDefinition`, the fields upstream sets. */
export interface PiToolDef {
  name: string;
  label?: string;
  description: string;
  promptSnippet?: string;
  parameters: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  exposure?: "direct" | "deferred";
  prepareArguments?(args: unknown): unknown;
  execute(
    id: string,
    params: Any,
    signal: AbortSignal | undefined,
    onUpdate: ((update: Partial<PiToolResult>) => void) | undefined,
    ctx: PiContext,
  ): Promise<PiToolResult>;
  renderCall?(args: Any, theme: PiTheme): PiComponent;
  renderResult?(result: PiToolResult, options: { expanded: boolean; isPartial: boolean }, theme: PiTheme): PiComponent;
}

export interface PiCommandDef {
  description?: string;
  handler(args: string, ctx: PiContext): Promise<void> | void;
}

export interface PiShortcutDef {
  description?: string;
  handler(ctx: PiContext): Promise<void> | void;
}

/** pi's `ExtensionContext`, the fields upstream reads. */
export interface PiContext {
  hasUI: boolean;
  ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
    select(title: string, options: string[], opts?: { signal?: AbortSignal }): Promise<string | undefined>;
    confirm(title: string, message: string, opts?: { signal?: AbortSignal }): Promise<boolean>;
    input(title: string, placeholder?: string, opts?: { signal?: AbortSignal }): Promise<string | undefined>;
    setWidget(key: string, lines: string[] | undefined): void;
    setStatus(key: string, text: string | undefined): void;
    theme: PiTheme;
  };
  model: PiModel | undefined;
  modelRegistry: PiModelRegistry;
  scopedModels: { model: PiModel }[];
  sessionManager: {
    getSessionId(): string | undefined;
    getBranch(): PiBranchEntry[];
    getEntries(): PiBranchEntry[];
  };
  cwd: string;
  signal?: AbortSignal;
  isIdle(): boolean;
  abort(): void;
  /** the hortus ctx behind it, for adapter code */
  hortus: Ctx;
}

export type PiBranchEntry =
  | { type: "message"; id: string; message: { role: string; content: unknown; [k: string]: unknown } }
  | { type: "custom"; id: string; customType: string; data: unknown };

type Handler = (event: Any, ctx: PiContext) => unknown;

/** Session entry types (`<plugin>:<type>`) this plugin writes. */
export const RESULTS_ENTRY = "web-search-results";
export const TOOLS_ENTRY = "web-tools";

/** What a `web-tools` entry records: which of this plugin's tools a run on the session declared. */
export interface ToolsRecord {
  active: string[];
  inactive: string[];
}

/** This plugin's slice of `SessionState.data`, rebuilt by its entry reducers (src/index.ts). */
export interface SessionData {
  /** ids of stored results the session holds (`web-search-results` entries) */
  results?: string[];
  /** the last `web-tools` record */
  tools?: ToolsRecord;
}

/** A tool block's `details` while it runs: an upstream partial result (its `onUpdate`). */
export const PARTIAL = "hortus-web-access:partial";
export interface PartialDetails {
  [PARTIAL]: true;
  content: PiContentPart[];
  details?: Record<string, unknown>;
}
export const isPartial = (d: unknown): d is PartialDetails =>
  typeof d === "object" && d !== null && (d as Record<string, unknown>)[PARTIAL] === true;

const MODEL_LESS: PiModelRegistry = {
  getAll: () => [],
  getAvailable: () => [],
  find: () => undefined,
  isUsingOAuth: () => false,
  getApiKeyAndHeaders: async () => ({ ok: false, error: "no model registry in this context" }),
  getProviderAuth: async () => undefined,
  streamSimple: () => ({
    result: async () => {
      throw new Error("no model registry in this context");
    },
  }),
};

/** Text and images of pi content parts. */
export function flatten(content: unknown): { text: string; images: Image[] } {
  if (typeof content === "string") return { text: content, images: [] };
  const parts = Array.isArray(content) ? (content as PiContentPart[]) : [];
  return {
    text: parts
      .filter((p) => p.type === "text")
      .map((p) => p.text ?? "")
      .join("\n"),
    images: parts
      .filter((p) => p.type === "image" && typeof p.data === "string")
      .map((p) => ({
        type: "image" as const,
        mediaType: (p.mimeType ?? "image/png") as Image["mediaType"],
        data: p.data as string,
      })),
  };
}

/** pi's `sendMessage` delivery as hortus's `send` mode. */
export function deliverOf(opts?: { triggerTurn?: boolean; deliverAs?: string }): "context" | "steer" | "after" {
  if (!opts?.triggerTurn || opts.deliverAs === "nextTurn") return "context";
  return opts.deliverAs === "followUp" ? "after" : "steer";
}

/** pi's argument validation (pi-ai `validateToolArguments`): optional nulls dropped, values converted, then checked. */
export function validateArguments(def: Pick<PiToolDef, "name" | "parameters">, raw: unknown): unknown {
  const args = structuredClone(raw ?? {}) as Record<string, unknown>;
  const schema = def.parameters as { properties?: Record<string, unknown>; required?: string[] };
  if (args && typeof args === "object" && !Array.isArray(args))
    for (const [key, value] of Object.entries(args))
      if (value === null && schema.properties?.[key] && !schema.required?.includes(key)) delete args[key];
  const converted = Value.Convert(def.parameters as never, args) as Record<string, unknown>;
  if (Value.Check(def.parameters as never, converted)) return converted;
  const errors = Value.Errors(def.parameters as never, converted)
    .map((e) => `  - ${e.instancePath || "root"}: ${e.message}`)
    .join("\n");
  throw new Error(
    `Validation failed for tool "${def.name}":\n${errors || "Unknown validation error"}\n\nReceived arguments:\n${JSON.stringify(raw, null, 2)}`,
  );
}

/** The ctx a call runs in (a tool's, command's or handler's), so `pi.appendEntry`/`sendMessage` reach its session. */
const current = new AsyncLocalStorage<Ctx>();

export class PiHost {
  readonly tools: PiToolDef[] = [];
  readonly commands = new Map<string, PiCommandDef>();
  readonly shortcuts = new Map<string, PiShortcutDef>();
  private readonly handlers = new Map<string, Set<Handler>>();
  /** this plugin's tools a run declares (pi's active tools); undefined: all */
  private active: Set<string> | undefined;
  /** the hortus tools made from `tools`, by name */
  readonly hortusTools = new Map<string, Tool>();
  /** the host ctx from `init`: follows the current session */
  hostCtx: Ctx | undefined;
  /** the name hortus loaded this plugin under (`ctx.plugin`) */
  plugin = "web-access";
  /** `setWidget` lines by key, for the TUI's `aboveInput` slot */
  readonly widgets = new Map<string, string[]>();
  private readonly widgetListeners = new Set<() => void>();
  /** usage of tool calls' own model calls, by call id, added to their results in `tool_result` */
  readonly usage = new Map<string, Usage>();

  /** The `pi` object upstream's default export gets. */
  readonly api = {
    registerTool: (def: PiToolDef) => {
      this.tools.push(def);
    },
    registerCommand: (name: string, def: PiCommandDef) => {
      this.commands.set(name, def);
    },
    registerShortcut: (key: string, def: PiShortcutDef) => {
      this.shortcuts.set(key, def);
    },
    on: (event: string, handler: Handler) => {
      let set = this.handlers.get(event);
      if (!set) {
        set = new Set();
        this.handlers.set(event, set);
      }
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
    sendMessage: (
      message: { customType: string; content: unknown; display?: boolean; details?: unknown },
      opts?: { triggerTurn?: boolean; deliverAs?: string },
    ) => {
      void this.sendMessage(message, opts);
    },
    appendEntry: (type: string, data: unknown) => {
      void this.appendEntry(type, data);
    },
    exec: (command: string, args: string[], opts?: { signal?: AbortSignal; timeout?: number; cwd?: string }) =>
      new Promise<{ stdout: string; stderr: string; code: number; killed: boolean }>((resolve) => {
        execFile(
          command,
          args,
          { signal: opts?.signal, timeout: opts?.timeout, cwd: opts?.cwd, encoding: "utf8" },
          (error, stdout, stderr) => {
            const err = error as (NodeJS.ErrnoException & { code?: number | string; killed?: boolean }) | null;
            const code = err ? (typeof err.code === "number" ? err.code : 1) : 0;
            resolve({
              stdout,
              stderr: stderr || (err && typeof err.code === "string" ? err.message : ""),
              code,
              killed: !!err?.killed,
            });
          },
        );
      }),
    getAllTools: () => this.tools.map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
    getActiveTools: () => this.activeNames(),
    setActiveTools: (names: string[]) => this.setActiveTools(names),
  };

  /** Fires upstream's handlers of `event` in registration order. */
  async emit(event: string, payload: unknown, ctx: PiContext): Promise<void> {
    for (const handler of [...(this.handlers.get(event) ?? [])])
      await current.run(ctx.hortus, async () => handler(payload, ctx));
  }

  hasHandlers(event: string): boolean {
    return (this.handlers.get(event)?.size ?? 0) > 0;
  }

  /** Runs `fn` as acting for `ctx` (its session gets `appendEntry`s and `sendMessage`s). */
  within<T>(ctx: Ctx, fn: () => T): T {
    return current.run(ctx, fn);
  }

  // ---- tools ----

  activeNames(): string[] {
    return this.tools.map((t) => t.name).filter((name) => !this.active || this.active.has(name));
  }

  isActive(name: string): boolean {
    return !this.active || this.active.has(name);
  }

  setActiveTools(names: string[]): void {
    const ours = new Set(this.tools.map((t) => t.name));
    const before = new Set(this.activeNames());
    this.active = new Set(names.filter((n) => ours.has(n)));
    // pi declares tools activated mid-run on the next request: so does hortus, for tools pushed into the run's tools
    const ctx = current.getStore();
    if (!ctx?.run) return;
    const added = this.activeNames().filter((n) => !before.has(n));
    for (const name of added) {
      const t = this.hortusTools.get(name);
      if (t && !ctx.tools.some((x) => x.name === name)) ctx.tools.push({ ...t, exposure: "direct" });
    }
    if (added.length && ctx.session) void this.recordTools(ctx, ctx.session);
  }

  /** Writes which of this plugin's tools runs on `session` declare now, unless its last record says the same. */
  async recordTools(ctx: Ctx, session: Session): Promise<void> {
    const active = this.activeNames();
    const inactive = this.tools.map((t) => t.name).filter((n) => !active.includes(n));
    const last = (session.getState().data[ctx.plugin] as SessionData | undefined)?.tools;
    if (last && last.active.join() === active.join() && last.inactive.join() === inactive.join()) return;
    await session.appendEntry(`${ctx.plugin}:${TOOLS_ENTRY}`, { active, inactive } satisfies ToolsRecord);
  }

  /** A hortus tool running upstream's `def`. */
  makeTool(def: PiToolDef): Tool {
    const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));
    const t = tool({
      name: def.name,
      description: def.description,
      inputSchema: z.looseObject({}),
      jsonSchema: json(def.parameters),
      ...(def.outputSchema ? { outputSchema: json(def.outputSchema) } : {}),
      ...(def.promptSnippet ? { prompt: `${def.name}: ${def.promptSnippet}` } : {}),
      exposure: def.exposure === "deferred" ? "codemode" : "direct",
      meta: { piWebAccess: { label: def.label ?? def.name } },
      execute: async (input, ctx: ToolCtx) => {
        let args: unknown;
        try {
          args = validateArguments(def, def.prepareArguments ? def.prepareArguments(input) : input);
        } catch (e) {
          return toolResult({ output: e instanceof Error ? e.message : String(e), isError: true });
        }
        const pctx = await this.extensionContext(ctx, { models: true });
        const onUpdate = (update: Partial<PiToolResult>) =>
          ctx.update({
            [PARTIAL]: true,
            content: (update.content ?? []).filter((p) => p.type === "text"),
            ...(update.details ? { details: update.details } : {}),
          } satisfies PartialDetails);
        const result = await current.run(ctx, () => def.execute(ctx.callId, args, ctx.signal, onUpdate, pctx));
        // the block's final details are upstream's result details (renderers read them; JSON as the session saves it)
        ctx.update(result.details === undefined ? undefined : json(result.details));
        if (result.usage) {
          const u = result.usage;
          this.usage.set(ctx.callId, {
            input: u.input ?? 0,
            output: u.output ?? 0,
            cacheRead: u.cacheRead ?? 0,
            ...(u.cacheWrite ? { cacheWrite: u.cacheWrite } : {}),
            ...(u.cost?.total ? { cost: u.cost.total } : {}),
          });
        }
        const { text, images } = flatten(result.content);
        return toolResult({
          output: text,
          ...(images.length ? { images } : {}),
          ...(result.isError ? { isError: true } : {}),
          ...(result.structuredContent !== undefined ? { value: result.structuredContent } : {}),
        });
      },
    });
    this.hortusTools.set(def.name, t);
    return t;
  }

  // ---- messages and entries ----

  /** The ctx a message or entry goes through: the acting call's, else the host's (the current session). */
  private actingCtx(): Ctx | undefined {
    const acting = current.getStore();
    if (!acting) return this.hostCtx;
    // a finished run's ctx: when its session is the current one, the host ctx reaches it as an idle session
    if (acting.run && !acting.busy() && this.hostCtx?.session?.id === acting.session?.id) return this.hostCtx;
    return acting;
  }

  async sendMessage(
    message: { customType: string; content: unknown; display?: boolean; details?: unknown },
    opts?: { triggerTurn?: boolean; deliverAs?: string },
  ): Promise<void> {
    const ctx = this.actingCtx();
    if (!ctx) return;
    const { text, images } = flatten(message.content);
    try {
      await ctx.send(
        {
          content: text,
          ...(images.length ? { images } : {}),
          meta: {
            plugin: ctx.plugin,
            type: message.customType,
            ...(message.details !== undefined ? { details: JSON.parse(JSON.stringify(message.details)) } : {}),
            ...(message.display !== undefined ? { display: message.display } : {}),
          },
        },
        { deliver: deliverOf(opts) },
      );
    } catch (e) {
      // the agent closed meanwhile
      console.error(`[web-access] could not send ${message.customType}: ${e instanceof Error ? e.message : e}`);
    }
  }

  async appendEntry(type: string, data: unknown): Promise<void> {
    const ctx = this.actingCtx();
    const session = ctx?.session;
    if (!ctx || !session) return;
    try {
      await session.appendEntry(`${ctx.plugin}:${type}`, data);
    } catch (e) {
      console.error(`[web-access] could not save ${type}: ${e instanceof Error ? e.message : e}`);
    }
  }

  // ---- widgets ----

  setWidget(key: string, lines: string[] | undefined): void {
    if (lines?.length) this.widgets.set(key, lines);
    else this.widgets.delete(key);
    for (const l of this.widgetListeners) l();
  }

  subscribeWidgets = (listener: () => void): (() => void) => {
    this.widgetListeners.add(listener);
    return () => {
      this.widgetListeners.delete(listener);
    };
  };

  // ---- context ----

  /** `session`'s branch as pi's session entries: messages, stored results and tool declarations. */
  branch(session: Session | undefined, plugin: string): PiBranchEntry[] {
    if (!session) return [];
    return session.entries().flatMap((e): PiBranchEntry[] => {
      if (e.type === "message") {
        const m = (e as { message: Message }).message;
        const role = m.role === "tool" ? "toolResult" : m.role;
        const content = m.role === "user" ? m.content : m.role === "assistant" ? m.text : m.results;
        return [{ type: "message", id: e.id, message: { role, content } }];
      }
      if (e.type === `${plugin}:${RESULTS_ENTRY}`)
        return [{ type: "custom", id: e.id, customType: RESULTS_ENTRY, data: (e as { data: unknown }).data }];
      if (e.type === `${plugin}:${TOOLS_ENTRY}`) {
        const r = (e as { data: ToolsRecord }).data;
        // as pi's transcript records tool changes: a system message listing tools added and removed
        return [
          {
            type: "message",
            id: e.id,
            message: {
              role: "system",
              content: "",
              toolsAdded: r.active.map((name) => ({ name })),
              toolsRemoved: r.inactive.map((name) => ({ name })),
            },
          },
        ];
      }
      return [];
    });
  }

  /**
   * pi's `ExtensionContext` for the hortus `ctx`. `models` builds the model registry (lists the providers' models, cached
   * for a while): tools and commands get it; event handlers, which don't call models, get a registry without models.
   */
  async extensionContext(ctx: Ctx, opts: { models?: boolean; session?: Session } = {}): Promise<PiContext> {
    const session = opts.session ?? ctx.session;
    const { registry, model } = opts.models ? await buildRegistry(ctx) : { registry: MODEL_LESS, model: undefined };
    const ask = async (question: string, options: string[] | undefined, signal?: AbortSignal, allowText = false) => {
      const answer = await ctx.ask(
        {
          question,
          ...(options ? { options: options.map((label) => ({ label })) } : {}),
          ...(allowText ? { allowText } : {}),
        },
        signal ? { signal } : {},
      );
      return typeof answer === "string" ? answer : undefined;
    };
    return {
      hasUI: ctx.host.ui === true || ctx.host.interactive,
      ui: {
        notify: (message, type) => void ctx.notify(message, type === "warning" ? "warn" : (type ?? "info")),
        select: (title, options, o) => ask(title, options, o?.signal),
        confirm: async (title, message, o) => (await ask(`${title}\n${message}`, ["Yes", "No"], o?.signal)) === "Yes",
        input: (title, placeholder, o) =>
          ask(placeholder ? `${title} (${placeholder})` : title, undefined, o?.signal, true),
        setWidget: (key, lines) => this.setWidget(key, lines),
        setStatus: (key, text) => void ctx.status(key, text),
        theme: piTheme(),
      },
      model,
      modelRegistry: registry,
      scopedModels: [],
      sessionManager: {
        getSessionId: () => session?.id,
        getBranch: () => this.branch(session, ctx.plugin),
        getEntries: () => this.branch(session, ctx.plugin),
      },
      cwd: ctx.cwd,
      signal: ctx.signal,
      isIdle: () => !ctx.busy(),
      abort: () => ctx.abort(),
      hortus: ctx,
    };
  }
}
