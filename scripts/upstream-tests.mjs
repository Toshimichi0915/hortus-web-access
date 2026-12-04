#!/usr/bin/env node
// Runs upstream's own test suite (upstream/test, node:test) against the vendored, patched sources, as upstream's
// `npm test` does. Tests of upstream's npm packaging and release scripts are skipped: they check the pi package, which
// this repo doesn't publish (see SYNC.md). Extra arguments are passed to `node --test` (e.g. a file name filter).
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const upstream = fileURLToPath(new URL("../upstream", import.meta.url));

/** test file -> why it is skipped */
export const SKIPPED = {
  "package-typebox-dependency.test.mjs": "packs and installs the pi npm package (needs the npm registry)",
  "publish-wrapper.test.mjs": "tests upstream's npm release script",
};

const filter = process.argv.slice(2).filter((a) => !a.startsWith("-"));
const flags = process.argv.slice(2).filter((a) => a.startsWith("-"));
const files = readdirSync(join(upstream, "test"))
  .filter((f) => f.endsWith(".test.mjs") && !(f in SKIPPED))
  .filter((f) => !filter.length || filter.some((x) => f.includes(x)))
  .sort()
  .map((f) => join("test", f));

// upstream's tests expect its dependencies in upstream/node_modules (mcp-server.test.mjs links them for its built bin):
// they are this repo's, so link them there (git-ignored, and left out by patches:check)
const modules = join(upstream, "node_modules");
if (!existsSync(modules)) symlinkSync(join("..", "node_modules"), modules, "dir");

for (const [file, why] of Object.entries(SKIPPED)) console.log(`# skipped ${file}: ${why}`);
const result = spawnSync(process.execPath, ["--import", "./test/isolate-env.mjs", "--test", ...flags, ...files], {
  cwd: upstream,
  stdio: "inherit",
});
process.exit(result.status ?? 1);
