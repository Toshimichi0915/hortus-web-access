// hortus plugin entry: runs the vendored pi-web-access (`upstream/index.ts`) against the pi API shim and exposes what it
// registers as hortus tools, commands, event handlers, session entry reducers and TUI renderers.
//
// `./config.ts` must stay the first import: it points the vendored modules at the config directory before they load.
// (A side-effect import, so import sorting never moves it.)
import "./config.ts";

import type { CliPlugin } from "@hortus/cli";
import { useUi } from "@hortus/cli";
import type { Command, Ctx, PluginEntry, SessionState } from "@hortus/core";
import initializeExtension from "../upstream/index.ts";
import { injectedEnv, injectSecrets } from "./config.ts";
import { matchesShortcut, parseKeyId } from "./keys.ts";
import {
  type PiShortcutDef,
  PiHost,
  RESULTS_ENTRY,
  type SessionData,
  TOOLS_ENTRY,
  type ToolsRecord,
} from "./pi-shim.ts";
import { entryRenderers, widgetSlot } from "./render/entries.tsx";
import { toolRenderer } from "./render/tools.tsx";

/** The name in hortus.json; `cli.entries` keys are fixed to it (see README: install under this name). */
export const PLUGIN_NAME = "web-access";

export const host = new PiHost();
initializeExtension(host.api as never);

const tools = host.tools.map((def) => host.makeTool(def));
const ownTools = new Set(host.tools.map((t) => t.name));
/** web_enable is registered only in "auto"/"dynamic" activation; without it every web tool stays declared. */
const LOADER = "web_enable";

const data = (state: SessionState, plugin: string): SessionData => (state.data[plugin] as SessionData) ?? {};

/** hortus-only commands running upstream's shortcuts, for terminals that can't send them. */
const SHORTCUT_COMMANDS: Record<string, string> = {
  "Review search results": "web-curate",
  "Toggle web search activity": "web-activity",
};

function shortcutCommands(): Command[] {
  return [...host.shortcuts].map(
    ([key, def], i): Command => ({
      name: SHORTCUT_COMMANDS[def.description ?? ""] ?? `web-shortcut-${i + 1}`,
      description: `${def.description ?? "Web access shortcut"} (same as ${key})`,
      run: async (_arg, ctx) => {
        await runShortcut(def, ctx);
      },
    }),
  );
}

async function runShortcut(def: PiShortcutDef, ctx: Ctx) {
  const pctx = await host.extensionContext(ctx);
  await host.within(ctx, () => def.handler(pctx));
}

const commands: Command[] = [
  ...[...host.commands].map(
    ([name, def]): Command => ({
      name,
      description: def.description ?? name,
      run: async (arg, ctx) => {
        const pctx = await host.extensionContext(ctx, { models: true });
        await host.within(ctx, () => def.handler(arg, pctx));
      },
    }),
  ),
  ...shortcutCommands(),
];

const shortcuts = [...host.shortcuts].flatMap(([id, def]) => {
  const parsed = parseKeyId(id);
  return parsed ? [{ shortcut: parsed, def }] : [];
});

const plugin: CliPlugin = {
  tools,
  commands,
  entries: {
    [RESULTS_ENTRY]: (entry: PluginEntry<{ id?: string }>, state, name) => {
      const d = data(state, name);
      const id = entry.data?.id;
      if (typeof id === "string")
        state.data[name] = { ...d, results: [...(d.results ?? []).filter((x) => x !== id), id] };
    },
    [TOOLS_ENTRY]: (entry: PluginEntry<ToolsRecord>, state, name) => {
      state.data[name] = { ...data(state, name), tools: entry.data };
    },
  },
  on: {
    init: async (_payload, ctx) => {
      host.hostCtx = ctx;
      host.plugin = ctx.plugin;
      await injectSecrets(ctx);
    },
    session_open: async ({ session, reason }, ctx) => {
      const pctx = await host.extensionContext(ctx, { session });
      await host.emit("session_start", { type: "session_start", reason }, pctx);
    },
    run_start: async (payload, ctx) => {
      const top = (ctx.run?.depth ?? 0) === 0;
      if (top && payload.source === "run") {
        const pctx = await host.extensionContext(ctx);
        await host.emit("before_agent_start", { type: "before_agent_start" }, pctx);
        await host.emit("agent_start", { type: "agent_start" }, pctx);
      }
      if (!top) return;
      // pi's active tools: the web tools a run declares (see tool-activation.ts)
      payload.tools = payload.tools.filter((t) => !ownTools.has(t.name) || host.isActive(t.name));
      if (payload.source === "run" && ownTools.has(LOADER) && ctx.session) await host.recordTools(ctx, ctx.session);
    },
    idle: async (_payload, ctx) => {
      if (!host.hasHandlers("agent_settled")) return;
      await host.emit("agent_settled", { type: "agent_settled" }, await host.extensionContext(ctx));
    },
    tool_call: async (payload, ctx) => {
      // credentials this plugin exported from secrets.json stay out of processes other tools start (builtin:bash)
      if (injectedEnv.size)
        payload.env = { ...payload.env, ...Object.fromEntries([...injectedEnv].map((name) => [name, ""])) };
      if (!host.hasHandlers("tool_call")) return;
      const { call } = payload;
      await host.emit(
        "tool_call",
        {
          type: "tool_call",
          toolCallId: call.id,
          toolName: call.name,
          input: call.input,
          ...(call.parentId ? { parentToolCallId: call.parentId } : {}),
        },
        await host.extensionContext(ctx),
      );
    },
    tool_result: (payload) => {
      const usage = host.usage.get(payload.call.id);
      if (!usage) return;
      host.usage.delete(payload.call.id);
      payload.result.usage = usage;
    },
    close: async (_payload, ctx) => {
      await host.emit("session_shutdown", { type: "session_shutdown" }, await host.extensionContext(ctx));
    },
  },
  cli: {
    tools: Object.fromEntries(
      host.tools.filter((d) => d.renderCall || d.renderResult).map((d) => [d.name, toolRenderer(d)]),
    ),
    entries: entryRenderers(PLUGIN_NAME, () => useUi((s) => s.expanded)),
    aboveInput: widgetSlot(host),
    keys: (input, key, _cli, ctx) => {
      const hit = shortcuts.find(({ shortcut }) => matchesShortcut(shortcut, input, key as never));
      if (!hit) return false;
      void runShortcut(hit.def, ctx).catch((e) =>
        ctx.notify(`web-access shortcut failed: ${e instanceof Error ? e.message : String(e)}`, "error"),
      );
      return true;
    },
  },
};

export default plugin;
