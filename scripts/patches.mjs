#!/usr/bin/env node
// Checks or applies patches/NNNN-*.patch over a pristine upstream checkout.
//
//   node scripts/patches.mjs check            vendored upstream/ == pristine upstream at UPSTREAM.json's commit + patches
//   node scripts/patches.mjs apply <dir>      applies the patches, in order, to <dir> (a fresh copy of upstream)
//
// `check` clones upstream at the recorded commit into a temp dir (needs network), copies the vendored file set over
// from it, applies the patches and compares the result with upstream/.
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const patchesDir = join(root, "patches");
const meta = JSON.parse(readFileSync(join(root, "UPSTREAM.json"), "utf8"));

/** Paths of upstream's repository that are not vendored (see SYNC.md). */
export const EXCLUDED = [
  ".git",
  ".github",
  ".gitignore",
  "node_modules",
  "dist",
  "banner.png",
  "pi-web-fetch-demo.mp4",
  "package-lock.json",
];

const patches = () =>
  readdirSync(patchesDir)
    .filter((f) => /^\d{4}-.*\.patch$/.test(f))
    .sort();

function apply(dir) {
  for (const p of patches()) {
    execFileSync("git", ["apply", "--whitespace=nowarn", join(patchesDir, p)], { cwd: dir, stdio: "inherit" });
    console.log(`applied ${p}`);
  }
}

const [command, target] = process.argv.slice(2);
if (command === "apply") {
  if (!target) throw new Error("usage: patches.mjs apply <dir>");
  apply(target);
} else if (command === "check") {
  const tmp = mkdtempSync(join(tmpdir(), "hwa-upstream-"));
  try {
    const clone = join(tmp, "clone");
    execFileSync("git", ["clone", "--quiet", `https://github.com/${meta.repo}.git`, clone], { stdio: "inherit" });
    execFileSync("git", ["checkout", "--quiet", meta.commit], { cwd: clone, stdio: "inherit" });
    const pristine = join(tmp, "pristine");
    cpSync(clone, pristine, { recursive: true, filter: (src) => !EXCLUDED.some((x) => src === join(clone, x)) });
    execFileSync("git", ["init", "--quiet"], { cwd: pristine });
    apply(pristine);
    rmSync(join(pristine, ".git"), { recursive: true, force: true });
    // the vendored tree without what builds and test runs leave in it (dist/, the node_modules link)
    const vendored = join(tmp, "vendored");
    const ours = join(root, "upstream");
    cpSync(ours, vendored, { recursive: true, filter: (src) => !EXCLUDED.some((x) => src === join(ours, x)) });
    execFileSync("git", ["diff", "--no-index", "--exit-code", "--stat", pristine, vendored], {
      stdio: "inherit",
    });
    console.log(`upstream/ matches ${meta.repo}@${meta.commit.slice(0, 12)} + ${patches().length} patch(es)`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
} else {
  console.error("usage: patches.mjs check | apply <dir>");
  process.exit(2);
}
