// Stands in for `@earendil-works/pi-ai/compat` in the bundle (esbuild alias). Upstream imports it only when pi's model
// registry has no `streamSimple`; the hortus registry (src/models.ts) always has one, so these are never reached.

const unavailable = (name: string) => () => {
  throw new Error(`@earendil-works/pi-ai/compat ${name} is not available under hortus; use the model registry`);
};

export const complete = unavailable("complete");
export const completeSimple = unavailable("completeSimple");
