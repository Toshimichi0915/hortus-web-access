// pi's `KeyId` shortcuts ("ctrl+shift+s") matched against Ink's key events, for `cli.keys`.

/** The parts of Ink's `Key` a shortcut looks at. */
export interface InkKey {
  ctrl?: boolean;
  shift?: boolean;
  meta?: boolean;
  super?: boolean;
  [name: string]: unknown;
}

export interface Shortcut {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

export function parseKeyId(id: string): Shortcut | undefined {
  const parts = id
    .toLowerCase()
    .split("+")
    .map((p) => p.trim());
  const key = parts.pop();
  if (!key) return undefined;
  const mods = new Set(parts);
  return { ctrl: mods.has("ctrl"), shift: mods.has("shift"), alt: mods.has("alt") || mods.has("meta"), key };
}

/**
 * Whether Ink's `(input, key)` is `shortcut`. Terminals without an extended keyboard protocol send Ctrl+Shift+S as
 * Ctrl+S (no shift): a ctrl shortcut with shift also matches when the terminal reports no shift, unless `strictShift`.
 */
export function matchesShortcut(shortcut: Shortcut, input: string, key: InkKey, strictShift = false): boolean {
  if (!!key.ctrl !== shortcut.ctrl) return false;
  if (!!key.meta !== shortcut.alt) return false;
  const name = shortcut.key;
  const named = name.length > 1 && key[name === "esc" ? "escape" : name === "enter" ? "return" : name] === true;
  if (!named && input.toLowerCase() !== name) return false;
  if (shortcut.shift) return !!key.shift || (!strictShift && shortcut.ctrl && name.length === 1);
  return !key.shift || name.length === 1;
}
