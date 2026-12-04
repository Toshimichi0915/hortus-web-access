// SGR-styled strings (what pi-tui components render) as styled spans for Ink's <Text>, so Ink applies the colors the
// terminal supports instead of passing raw escapes through.

export interface StyledSpan {
  text: string;
  color?: string;
  backgroundColor?: string;
  bold?: boolean;
  dimColor?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  inverse?: boolean;
}

const BASIC = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];
const BRIGHT = [
  "gray",
  "redBright",
  "greenBright",
  "yellowBright",
  "blueBright",
  "magentaBright",
  "cyanBright",
  "whiteBright",
];

const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`;

/** Applies one SGR sequence's parameters to `style`. */
function apply(style: Omit<StyledSpan, "text">, params: number[]): void {
  for (let i = 0; i < params.length; i++) {
    const p = params[i] ?? 0;
    if (p === 0) for (const k of Object.keys(style)) delete style[k as keyof typeof style];
    else if (p === 1) style.bold = true;
    else if (p === 2) style.dimColor = true;
    else if (p === 3) style.italic = true;
    else if (p === 4) style.underline = true;
    else if (p === 7) style.inverse = true;
    else if (p === 9) style.strikethrough = true;
    else if (p === 22) {
      delete style.bold;
      delete style.dimColor;
    } else if (p === 23) delete style.italic;
    else if (p === 24) delete style.underline;
    else if (p === 27) delete style.inverse;
    else if (p === 29) delete style.strikethrough;
    else if (p >= 30 && p <= 37) style.color = BASIC[p - 30];
    else if (p >= 90 && p <= 97) style.color = BRIGHT[p - 90];
    else if (p === 39) delete style.color;
    else if (p >= 40 && p <= 47) style.backgroundColor = BASIC[p - 40];
    else if (p >= 100 && p <= 107) style.backgroundColor = BRIGHT[p - 100];
    else if (p === 49) delete style.backgroundColor;
    else if (p === 38 || p === 48) {
      const key = p === 38 ? "color" : "backgroundColor";
      if (params[i + 1] === 2) {
        style[key] = hex(params[i + 2] ?? 0, params[i + 3] ?? 0, params[i + 4] ?? 0);
        i += 4;
      } else if (params[i + 1] === 5) {
        style[key] = `ansi256(${params[i + 2] ?? 0})`;
        i += 2;
      }
    }
  }
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escapes is the point
const ESCAPE = /\x1b\[([0-9;]*)m|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-9;?]*[A-Za-z]/g;

/** `line`'s text in styled spans; escapes other than SGR (OSC links, cursor moves) are dropped. */
export function parseAnsi(line: string): StyledSpan[] {
  const spans: StyledSpan[] = [];
  const style: Omit<StyledSpan, "text"> = {};
  let last = 0;
  const push = (text: string) => {
    if (text) spans.push({ text, ...style });
  };
  for (const m of line.matchAll(ESCAPE)) {
    push(line.slice(last, m.index));
    last = (m.index ?? 0) + m[0].length;
    if (m[1] !== undefined) apply(style, m[1] === "" ? [0] : m[1].split(";").map(Number));
  }
  push(line.slice(last));
  return spans;
}
