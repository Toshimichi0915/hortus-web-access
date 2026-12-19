// Stands in for `@earendil-works/pi-ai` in the bundle (esbuild alias). Since 0.49.0 the vendored modules import only
// types from it (summary-review.ts clamps thinking levels itself); the alias stays so a future value import can't pull
// the real package into the bundle unnoticed.

/** pi clamps a thinking level to what the model takes; hortus fits efforts per request itself (`fitEffort`). */
export function clampThinkingLevel(_model: unknown, level: string): string {
  return level;
}
