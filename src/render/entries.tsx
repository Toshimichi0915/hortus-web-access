// Renderers for the messages upstream sends (`pi.sendMessage` custom types) and its session entries, plus the activity
// widget (`ctx.ui.setWidget`) drawn above the prompt.
import { stripVTControlCharacters } from "node:util";
import type { EntryRenderer, EntryView } from "@hortus/cli";
import { useTheme } from "@hortus/cli";
import { Box, Text } from "ink";
import type { ComponentType } from "react";
import { useSyncExternalStore } from "react";
import type { PiHost } from "../pi-shim.ts";
import { AnsiLines } from "./lines.tsx";

/** Message types upstream sends, with the label and color token its header shows. */
export const MESSAGE_TYPES: Record<string, { label: string; color: string }> = {
  "web-search-content-ready": { label: "web content ready", color: "green" },
  "web-search-error": { label: "web content fetch failed", color: "red" },
  "web-search-results": { label: "web search results", color: "accent" },
  "curator-config": { label: "search curator", color: "accent" },
  "google-account": { label: "google account", color: "accent" },
};

const COLLAPSED_LINES = 12;

/** The rows a message entry shows: its header, then its text (cut unless expanded). */
export function messageRows(view: EntryView, type: string, expanded: boolean): { text: string; color: string }[] {
  const { label, color } = MESSAGE_TYPES[type] ?? { label: type, color: "accent" };
  const lines = view.entry.text.split("\n");
  const shown = expanded || lines.length <= COLLAPSED_LINES ? lines : lines.slice(0, COLLAPSED_LINES);
  return [
    { text: `◆ ${label}`, color },
    ...shown.map((text) => ({ text, color: "customMessageText" })),
    ...(shown.length < lines.length
      ? [{ text: `... (${lines.length - shown.length} more lines, ctrl+o to expand)`, color: "muted" }]
      : []),
  ];
}

/** A plugin entry of this kind that is a session entry (`appendEntry`'s data), not a message: drawn as nothing. */
const isSessionEntry = (view: EntryView) => view.entry.meta === undefined && view.entry.data !== undefined;

function messageRenderer(type: string, useExpanded: () => boolean): EntryRenderer {
  return {
    // biome-ignore lint/correctness/noComponentHookFactories: made once per message type, not per render
    Render: (view) => {
      const theme = useTheme();
      const expanded = useExpanded();
      if (isSessionEntry(view)) return null;
      return (
        <Box flexDirection="column">
          {messageRows(view, type, expanded).map((row, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: rows are positional
            <Text key={i} color={theme[row.color] || undefined} bold={i === 0} wrap="wrap">
              {row.text || " "}
            </Text>
          ))}
        </Box>
      );
    },
    text: (view) =>
      isSessionEntry(view)
        ? ""
        : messageRows(view, type, false)
            .map((r) => r.text)
            .join("\n"),
  };
}

/** `cli.entries` for every upstream message type, keyed `<plugin>:<type>`. */
export function entryRenderers(plugin: string, useExpanded: () => boolean): Record<string, EntryRenderer> {
  return Object.fromEntries(
    Object.keys(MESSAGE_TYPES).map((type) => [`${plugin}:${type}`, messageRenderer(type, useExpanded)]),
  );
}

/** The `aboveInput` slot: what was there, then upstream's widgets (the Ctrl+Shift+W activity monitor). */
export function widgetSlot(host: PiHost): ComponentType<{ Default: ComponentType }> {
  let version = 0;
  const subscribe = (listener: () => void) =>
    host.subscribeWidgets(() => {
      version++;
      listener();
    });
  // biome-ignore lint/correctness/noComponentHookFactories: made once, when the plugin loads
  return function WebWidgets({ Default }) {
    useSyncExternalStore(subscribe, () => version);
    const lines = [...host.widgets.values()].flat();
    return (
      <Box flexDirection="column">
        <Default />
        <AnsiLines lines={lines} />
      </Box>
    );
  };
}

/** Plain text of the widget lines, for tests and copy. */
export const widgetText = (host: PiHost) =>
  [...host.widgets.values()]
    .flat()
    .map((l) => stripVTControlCharacters(l))
    .join("\n");
