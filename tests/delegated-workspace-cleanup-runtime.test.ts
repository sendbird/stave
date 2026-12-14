import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";

function runCleanupFixture(...args: string[]) {
  mkdirSync("test-results", { recursive: true });
  const root = mkdtempSync(path.resolve("test-results/delegated-cleanup-runtime-"));
  try {
    const output = path.join(root, "check.cjs");
    const built = spawnSync(process.execPath, ["build", "tests/fixtures/delegated-workspace-cleanup-runtime-check.ts", "--outfile", output, "--target=node", "--format=cjs", "--external=better-sqlite3", "--external=electron", "--external=node-pty", '--define=import.meta.env.BASE_URL="/"'], { encoding: "utf8" });
    expect(built.stderr).toBe("");
    expect(built.status).toBe(0);
    const require = createRequire(import.meta.url);
    const executed = spawnSync(require("electron"), [output, ...args], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_PATH: path.resolve("node_modules") }, encoding: "utf8" });
    expect(executed.stderr).toBe("");
    expect(executed.status).toBe(0);
  } finally { rmSync(root, { recursive: true, force: true }); }
}

test("delegated child workspaces nest across a restart and are archived only once every cleanup rule holds", () => {
  runCleanupFixture();
}, 60_000);

test("unclaimed delegated checkouts are archived only when unowned and clean, keeping the branch", () => {
  runCleanupFixture("--unclaimed");
}, 60_000);

test("task wrap-up checks approval against live delegation, checkout, merge and task ownership", () => {
  runCleanupFixture("--task");
}, 60_000);
