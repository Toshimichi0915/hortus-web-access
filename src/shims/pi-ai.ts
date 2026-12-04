// Stands in for `@earendil-works/pi-ai` in the bundle (esbuild alias): the vendored modules use only this of it.

/** pi clamps a thinking level to what the model takes; hortus fits efforts per request itself (`fitEffort`). */
export function clampThinkingLevel(_model: unknown, level: string): string {
  return level;
}
