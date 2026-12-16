import { afterEach, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { mergedInputs, resolveMergedBase } from "../electron/host-service/tars-prerequisites";
import type { TarsPublishRunner } from "../electron/host-service/tars-publish";
import type { TarsResponsibility } from "../src/lib/tars/types";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "tars-merged-base-"));
  roots.push(root);
  const remote = path.join(root, "remote"), source = path.join(root, "source");
  git(root, "init", "-b", "main", remote);
  const commit = (file: string) => {
    writeFileSync(path.join(remote, file), file);
    git(remote, "add", file);
    git(remote, "commit", "-m", file);
    return git(remote, "rev-parse", "HEAD");
  };
  const old = commit("original");
  git(root, "clone", "--no-local", remote, source);
  const live = [1, 2].map(number => ({
    number, url: "https://github.com/example/repo/pull/" + number, state: "MERGED", isCrossRepository: false,
    headRefName: "work-" + number, baseRefName: "main", headRefOid: String(number).repeat(40),
    mergeCommit: { oid: commit("result-" + number) },
  }));
  const files = live.map(pr => ({ id: pr.headRefName, agentRunId: "run", repositoryPath: source,
    publication: { state: "opened", branch: pr.headRefName, commit: pr.headRefOid, base: pr.baseRefName,
      url: pr.url, number: pr.number, agentRunId: "run", watch: { stopped: "merged" } } } as TarsResponsibility));
  const row = { repositoryPath: source } as TarsResponsibility;
  // Stub the remote identity and PR API only. Fetch, reachability and checkout use real Git.
  const run: TarsPublishRunner = async (cmd, args, cwd) => {
    if (cmd === "gh") return { ok: true, code: 0, stdout: JSON.stringify(live[Number(args[2]) - 1]), stderr: "" };
    if (args[0] === "remote") return { ok: true, code: 0, stdout: "git@github.com:example/repo.git", stderr: "" };
    const result = spawnSync(cmd, args, { cwd, encoding: "utf8" });
    return { ok: result.status === 0, code: result.status, stdout: result.stdout, stderr: result.stderr };
  };
  return { root, source, remote, old, commit, files, row, live, run };
}

test("both merged inputs reach an isolated worktree without moving the stale source checkout", async () => {
  const f = fixture();
  const base = await resolveMergedBase(f.row, f.files, f.run);
  expect(base).toBe(f.live[1]!.mergeCommit.oid);
  expect(git(f.source, "rev-parse", "HEAD")).toBe(f.old);
  expect(git(f.source, "rev-parse", "origin/main")).toBe(f.old);
  const output = path.join(f.root, "output");
  git(f.source, "worktree", "add", "-b", "output", output, base);
  for (const file of ["result-1", "result-2"]) expect(readFileSync(path.join(output, file), "utf8")).toBe(file);
  const saved = { ...f.row, mergedBase: { branch: "main", commit: base, inputs: mergedInputs(f.files) } };
  f.commit("later");
  expect(await resolveMergedBase(saved, f.files, f.run)).toBe(base);
  git(f.remote, "checkout", "-B", "main", f.old);
  await expect(resolveMergedBase(saved, f.files, f.run)).rejects.toThrow();
});

test("a merged label cannot replace proof of the head, repository, destination and merge ancestry", async () => {
  const f = fixture();
  const original = f.live[1]!;
  for (const change of [{ state: "OPEN" }, { isCrossRepository: true }, { headRefOid: "e".repeat(40) },
    { baseRefName: "other" }, { number: 3 }, { mergeCommit: null }, { mergeCommit: { oid: "a".repeat(40) } }]) {
    f.live[1] = { ...original, ...change } as typeof original;
    await expect(resolveMergedBase(f.row, f.files, f.run)).rejects.toThrow();
  }
});
