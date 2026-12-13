import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  diffSourceControlFile,
  discardSourceControlPath,
  stageSourceControlFile,
  stageSourceControlFiles,
  unstageSourceControlFile,
} from "../electron/host-service/scm-runtime";

test("single and bulk actions never reinterpret a status path as a rename or Git pattern", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "scm-exact-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const staged = () => git("diff", "--cached", "--name-only", "-z").split("\0").filter(Boolean);
  const selected = ["alpha -> beta", " doc", "a*", ":(glob)*", "문서#1", "line\nbreak", "nested/doc"];
  const others = ["alpha", "beta", "doc"];
  try {
    git("init", "-q");
    mkdirSync(join(cwd, "nested"));
    for (const path of [...selected, ...others]) writeFileSync(join(cwd, path), path);
    git("add", "-A");
    git("-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "--no-gpg-sign", "-qm", "base");
    for (const path of [...selected, ...others]) writeFileSync(join(cwd, path), "modified");
    for (const path of selected) {
      expect((await stageSourceControlFile({ path, cwd })).ok).toBe(true);
      expect(staged()).toEqual([path]);
      expect(await diffSourceControlFile({ path, cwd })).toMatchObject({ oldContent: path, newContent: "modified" });
      expect((await unstageSourceControlFile({ path, cwd })).ok).toBe(true);
      expect(staged()).toEqual([]);
    }
    expect((await stageSourceControlFiles({ paths: selected, cwd })).ok).toBe(true);
    expect(staged().sort()).toEqual([...selected].sort());
    git("restore", "--staged", ".");
    for (const path of selected) {
      expect((await discardSourceControlPath({ cwd, path })).ok).toBe(true);
      expect(readFileSync(join(cwd, path), "utf8")).toBe(path);
    }
    for (const path of others) expect(readFileSync(join(cwd, path), "utf8")).toBe("modified");
    git("mv", "alpha -> beta", "renamed");
    const rename = { cwd, oldPath: "alpha -> beta", path: "renamed" };
    writeFileSync(join(cwd, "renamed"), "amended");
    expect((await discardSourceControlPath(rename)).ok).toBe(true);
    expect(readFileSync(join(cwd, "renamed"), "utf8")).toBe("alpha -> beta");
    writeFileSync(join(cwd, "renamed"), "amended");
    expect((await stageSourceControlFile(rename)).ok).toBe(true);
    expect(git("show", ":renamed")).toBe("amended");
    expect((await unstageSourceControlFile({ cwd, oldPath: "alpha -> beta", path: "renamed" })).ok).toBe(true);
    expect(staged()).toEqual([]);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 60_000);

test("a stale file selection cannot stage or clean a replacement directory", async () => {
  const cwd = mkdtempSync(join(tmpdir(), "scm-directory-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd });
    writeFileSync(join(cwd, "a*"), "remove");
    writeFileSync(join(cwd, "also"), "untouched");
    expect((await discardSourceControlPath({ cwd, path: "a*" })).ok).toBe(true);
    expect(existsSync(join(cwd, "a*"))).toBe(false);
    expect(readFileSync(join(cwd, "also"), "utf8")).toBe("untouched");
    mkdirSync(join(cwd, "replaced"));
    writeFileSync(join(cwd, "replaced", "keep"), "untouched");
    expect((await stageSourceControlFiles({ cwd, paths: ["replaced"] })).ok).toBe(false);
    expect((await discardSourceControlPath({ cwd, path: "replaced" })).ok).toBe(false);
    expect(readFileSync(join(cwd, "replaced", "keep"), "utf8")).toBe("untouched");
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}, 30_000);
