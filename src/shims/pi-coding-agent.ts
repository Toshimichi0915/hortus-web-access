// Stands in for `@earendil-works/pi-coding-agent` in the bundle (esbuild alias): the values the vendored modules import.
import { join } from "node:path";
import { hortusDir } from "../hortus-dir.ts";

export { resizeImage } from "../image-resize.ts";

/** pi's agent dir (`~/.pi/agent`); under hortus, `~/.hortus/web-access` (the upgrade notice's state lives there). */
export function getAgentDir(): string {
  return join(hortusDir(), "web-access");
}

interface BranchEntry {
  type: string;
  message?: unknown;
}

/** The messages of a session branch, as `getBranch()` (src/pi-shim.ts) gives it. */
export function buildSessionContext(entries: readonly BranchEntry[]): { messages: unknown[] } {
  return { messages: entries.filter((e) => e.type === "message" && e.message).map((e) => e.message) };
}
