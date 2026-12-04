#!/usr/bin/env node
// Bundles the hortus plugin (dist/index.js) and the standalone MCP server (dist/mcp-cli.js).
//
// - npm dependencies stay external: they resolve from this directory's node_modules at runtime.
// - @hortus/*, react and ink stay external: hortus resolves a plugin's imports of them to its own copies.
// - @earendil-works/pi-coding-agent and pi-ai are pi itself: aliased to the small stand-ins in src/shims.
//   @earendil-works/pi-tui is a real (MIT) dependency, used to draw upstream's tool renderers.
import { chmodSync, readFileSync } from "node:fs";
import { build } from "esbuild";

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const external = [
  ...Object.keys(pkg.dependencies ?? {}),
  "@hortus/core",
  "@hortus/cli",
  "react",
  "react/jsx-runtime",
  "ink",
  "zustand",
];
const alias = {
  "@earendil-works/pi-coding-agent": "./src/shims/pi-coding-agent.ts",
  "@earendil-works/pi-ai/compat": "./src/shims/pi-ai-compat.ts",
  "@earendil-works/pi-ai": "./src/shims/pi-ai.ts",
};

/**
 * upstream/upgrade-notice.ts finds CHANGELOG.md next to its bundle's parent (an npm install of pi-web-access); here it
 * is upstream/CHANGELOG.md. A build-time rewrite instead of a patch, as it only concerns where the bundle lives.
 */
const changelog = {
  name: "upstream-changelog",
  setup(b) {
    b.onLoad({ filter: /upstream[\\/]upgrade-notice\.ts$/ }, (args) => {
      const source = readFileSync(args.path, "utf8");
      const from = '"../CHANGELOG.md"';
      if (!source.includes(from))
        throw new Error(`upgrade-notice.ts no longer contains ${from}: update scripts/build.mjs`);
      return { contents: source.replace(from, '"../upstream/CHANGELOG.md"'), loader: "ts" };
    });
  },
};

const options = {
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  outdir: "dist",
  jsx: "automatic",
  alias,
  plugins: [changelog],
  logLevel: "warning",
  // CommonJS dependencies bundled into ESM (none expected) would need `require`
  banner: {
    js: 'import { createRequire as __hwaCreateRequire } from "node:module"; const require = __hwaCreateRequire(import.meta.url);',
  },
};

await build({ ...options, entryPoints: { index: "src/index.ts" }, external });
// the MCP bin runs without pi or hortus: it bundles typebox like upstream's bin does
await build({
  ...options,
  entryPoints: { "mcp-cli": "src/mcp-cli.ts" },
  external: external.filter((name) => name !== "typebox"),
});
chmodSync("dist/mcp-cli.js", 0o755);
console.log("built dist/index.js and dist/mcp-cli.js");
