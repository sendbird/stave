import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import path from "node:path";

// The fixture runs under Electron-as-node so the cleanup runtime uses the app's SQLite build.
mkdirSync("test-results", { recursive: true });
const root = mkdtempSync(path.resolve("test-results/workspace-tidy-"));
const output = path.join(root, "check.cjs");
const run = (scenario: string) => {
  const require = createRequire(import.meta.url);
  return spawnSync(require("electron"), [output, scenario], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", NODE_PATH: path.resolve("node_modules") }, encoding: "utf8" });
};

beforeAll(() => {
  const built = spawnSync(process.execPath, ["build", "tests/fixtures/workspace-tidy-check.ts", "--outfile", output, "--target=node", "--format=cjs", "--external=better-sqlite3", "--external=electron", "--external=node-pty", '--define=import.meta.env.BASE_URL="/"'], { encoding: "utf8" });
  expect(built.stderr).toBe("");
  expect(built.status).toBe(0);
});
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

test("tidy archives finished workspaces, keeps every branch and leaves the rest, after a dry run that changes nothing", () => {
  const executed = run("main");
  expect(executed.stderr).toBe("");
  expect(executed.status).toBe(0);
}, 120_000);

test("automatic tidy runs only for opted-in repositories, records its actions as automatic and waits a day after a failure", () => {
  const executed = run("automatic");
  expect(executed.stderr).toBe("");
  expect(executed.status).toBe(0);
}, 120_000);

test.each([
  ["confirmed", "confirmed tidy rejects a moved tip and restores a safely deleted branch"],
  ["delay", "automatic tidy waits for the selected delay and leaves restored workspaces"],
])("%s: %s", (scenario) => {
  const executed = run(scenario);
  expect(executed.stderr).toBe("");
  expect(executed.status).toBe(0);
}, 120_000);
