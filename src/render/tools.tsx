// Upstream's `renderCall`/`renderResult` (pi-tui components) as hortus tool renderers: the components render to ANSI
// lines at the block's width, which Ink draws as they are. Collapsed/expanded (Ctrl+O) and partial (progress) views are
// upstream's own.
import { stripVTControlCharacters } from "node:util";
import type { ToolRenderer, ToolView } from "@hortus/cli";
import { AnsiLines } from "./lines.tsx";
import { isPartial, type PiToolDef, type PiToolResult } from "../pi-shim.ts";
import { type PiTheme, piTheme } from "./theme.ts";

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The call's arguments: its input once complete, else what streamed so far when it parses. */
export function callArgs(view: Pick<ToolView, "call" | "partial">): Record<string, unknown> | undefined {
  if (isRecord(view.call.input) && Object.keys(view.call.input).length) return view.call.input;
  if (view.partial) {
    try {
      const parsed = JSON.parse(view.partial);
      if (isRecord(parsed)) return parsed;
    } catch {
      // still streaming
    }
    return undefined;
  }
  return isRecord(view.call.input) ? view.call.input : {};
}

/** What upstream's `renderResult` gets for the block now: a partial update, the result, or nothing yet. */
export function resultOf(
  view: Pick<ToolView, "result" | "details">,
): { result: PiToolResult; partial: boolean } | undefined {
  if (!view.result) {
    if (!isPartial(view.details)) return undefined;
    return { result: { content: view.details.content, details: view.details.details ?? {} }, partial: true };
  }
  const content = [{ type: "text", text: view.result.output }];
  // a result upstream didn't make (a gate blocked the call, it threw): its text as the error
  if (!isRecord(view.details))
    return {
      result: { content, details: view.result.isError ? { error: view.result.output } : {} },
      partial: false,
    };
  return { result: { content, details: view.details, isError: view.result.isError }, partial: false };
}

/** The block's lines (ANSI-styled), as upstream draws them. */
export function toolLines(def: PiToolDef, view: ToolView, theme: PiTheme = piTheme()): string[] {
  const width = Math.max(10, view.width);
  const label = def.label ?? def.name;
  const lines: string[] = [];
  const args = callArgs(view);
  try {
    if (args && def.renderCall) lines.push(...def.renderCall(args, theme).render(width));
    else lines.push(theme.fg("toolTitle", theme.bold(args ? def.name : `${label}…`)));
  } catch {
    lines.push(theme.fg("toolTitle", theme.bold(def.name)));
  }
  const r = resultOf(view);
  if (!r) return lines;
  try {
    if (def.renderResult)
      lines.push(
        ...def.renderResult(r.result, { expanded: view.expanded === true, isPartial: r.partial }, theme).render(width),
      );
    else {
      const text = r.result.content.map((p) => p.text ?? "").join("\n");
      const shown = view.expanded ? text : text.split("\n").slice(0, 10).join("\n");
      lines.push(...shown.split("\n").map((l) => theme.fg(r.result.isError ? "error" : "toolOutput", l)));
    }
  } catch (e) {
    lines.push(theme.fg("error", `render failed: ${e instanceof Error ? e.message : String(e)}`));
  }
  return lines;
}

/** A hortus renderer drawing `def`'s pi renderers. */
export function toolRenderer(def: PiToolDef): ToolRenderer {
  return {
    // biome-ignore lint/correctness/noComponentHookFactories: made once per tool, not per render
    Render: (view) => <AnsiLines lines={toolLines(def, view)} />,
    text: (view) =>
      toolLines(def, view, piTheme(false))
        .map((l) => stripVTControlCharacters(l).trimEnd())
        .join("\n"),
  };
}
