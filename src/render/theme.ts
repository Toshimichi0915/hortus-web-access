// pi's theme (`theme.fg(token, text)`, `theme.bg`, `theme.bold`) over hortus's theme tokens, as ANSI escapes: upstream's
// renderers build pi-tui `Text`/`Box` components from such strings, which Ink then draws as they are.
import { theme as hortusTheme } from "@hortus/cli";

/** pi theme token -> hortus theme token. */
const FG: Record<string, string> = {
  accent: "accent",
  dim: "dim",
  muted: "muted",
  error: "red",
  success: "green",
  warning: "yellow",
  toolTitle: "toolTitle",
  toolOutput: "toolOutput",
  text: "text",
  border: "border",
  borderAccent: "accent",
  borderMuted: "borderIdle",
  thinkingText: "thinking",
  customMessageText: "customMessageText",
  mdHeading: "mdHeading",
  mdLink: "mdLink",
  mdCode: "mdCode",
};
const BG: Record<string, string> = {
  toolErrorBg: "toolError",
  toolSuccessBg: "toolDone",
  toolPendingBg: "toolRunning",
  userMessageBg: "userBackground",
  customMessageBg: "customMessageBg",
  selectedBg: "selectedBg",
};

const NAMED: Record<string, number> = {
  black: 30,
  red: 31,
  green: 32,
  yellow: 33,
  blue: 34,
  magenta: 35,
  cyan: 36,
  white: 37,
  gray: 90,
  grey: 90,
};

/** The SGR parameters for color `c` (`#rrggbb`, `#rgb` or a basic name) in the foreground or background. */
function sgr(c: string | undefined, background: boolean): string | undefined {
  if (!c) return undefined;
  let hex = c.startsWith("#") ? c.slice(1) : undefined;
  if (hex?.length === 3) hex = [...hex].map((x) => x + x).join("");
  if (hex && /^[0-9a-f]{6}$/i.test(hex)) {
    const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    return `${background ? 48 : 38};2;${r};${g};${b}`;
  }
  const n = NAMED[c.toLowerCase()];
  return n === undefined ? undefined : String(background ? n + 10 : n);
}

export interface PiTheme {
  fg(token: string, text: string): string;
  bg(token: string, text: string): string;
  bold(text: string): string;
  italic(text: string): string;
  underline(text: string): string;
  strikethrough(text: string): string;
  inverse(text: string): string;
}

/** The current hortus theme as pi's `Theme` (read at each call, so `/theme` switches apply to new draws). */
export function piTheme(colors = true): PiTheme {
  const wrap = (open: string | undefined, close: string, text: string) =>
    colors && open ? `\x1b[${open}m${text}\x1b[${close}m` : text;
  const token = (map: Record<string, string>, name: string) => hortusTheme[map[name] ?? name];
  return {
    fg: (name, text) => wrap(sgr(token(FG, name), false), "39", text),
    bg: (name, text) => wrap(sgr(token(BG, name), true), "49", text),
    bold: (text) => wrap("1", "22", text),
    italic: (text) => wrap("3", "23", text),
    underline: (text) => wrap("4", "24", text),
    strikethrough: (text) => wrap("9", "29", text),
    inverse: (text) => wrap("7", "27", text),
  };
}
