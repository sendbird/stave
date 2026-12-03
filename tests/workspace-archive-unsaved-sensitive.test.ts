import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countUnsavedArchiveSensitiveFiles } from "../electron/host-service/workspace-archive-sensitive-files";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "archive-unsaved-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

test("counts the secret-like ignored files an archive would remove without a copy", async () => {
  writeFileSync(join(root, ".env"), "TOKEN=1");
  writeFileSync(join(root, ".env.local"), "x".repeat(1024 * 1024 + 1));
  writeFileSync(join(root, "notes.md"), "x".repeat(1024 * 1024 + 1));
  mkdirSync(join(root, "node_modules/pkg"), { recursive: true });
  writeFileSync(join(root, "node_modules/pkg/.env"), "x".repeat(1024 * 1024 + 1));
  symlinkSync("/tmp/shared-secrets", join(root, "secrets.json"));
  // A small secret is copied; one over the size limit is not. A file that is not secret-like, a
  // dependency tree, a link and a file that is gone are not the archive's to keep.
  expect(await countUnsavedArchiveSensitiveFiles(root, [".env"])).toBe(0);
  expect(await countUnsavedArchiveSensitiveFiles(root, [".env", ".env.local", "notes.md", "node_modules/pkg/.env", "secrets.json", "gone/.env"])).toBe(1);
  // Past the file limit, every further secret would be lost.
  const many = Array.from({ length: 53 }, (_, index) => `config-${index}/.env`);
  expect(await countUnsavedArchiveSensitiveFiles(root, many)).toBe(3);
});
