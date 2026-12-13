import { describe, expect, test } from "bun:test";
import {
  formatWorkspaceFilePathForDisplay,
  isLiteralWorkspaceFilePath,
  normalizeRelativeWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "@/lib/workspace-file-path";

describe("normalizeRelativeWorkspaceFilePath", () => {
  test("normalizes safe relative workspace file paths", () => {
    expect(normalizeRelativeWorkspaceFilePath({ filePath: "./docs\\guide.md/" })).toBe("docs/guide.md");
  });

  test("rejects parent-relative paths", () => {
    expect(normalizeRelativeWorkspaceFilePath({ filePath: "../docs/guide.md" })).toBeNull();
  });
});

describe("resolveWorkspaceRelativeFilePath", () => {
  test("converts workspace absolute paths to relative paths", () => {
    expect(resolveWorkspaceRelativeFilePath({
      filePath: "/tmp/stave/docs/guide.md",
      workspacePath: "/tmp/stave",
    })).toBe("docs/guide.md");
  });

  test("collapses repeated workspace prefixes", () => {
    expect(resolveWorkspaceRelativeFilePath({
      filePath: "/tmp/stave//tmp/stave/docs/guide.md",
      workspacePath: "/tmp/stave",
    })).toBe("docs/guide.md");
  });

  test("rejects absolute paths outside the workspace", () => {
    expect(resolveWorkspaceRelativeFilePath({
      filePath: "/tmp/other/docs/guide.md",
      workspacePath: "/tmp/stave",
    })).toBeNull();
  });
});

describe("formatWorkspaceFilePathForDisplay", () => {
  test("prefers workspace-relative display paths when possible", () => {
    expect(formatWorkspaceFilePathForDisplay({
      filePath: "/tmp/stave//tmp/stave/docs/guide.md",
      workspacePath: "/tmp/stave",
    })).toBe("docs/guide.md");
  });
});


test("literal names preserve link punctuation but never leave the workspace", () => {
  expect(isLiteralWorkspaceFilePath(".stave/scratch/test#1%20.json")).toBe(true);
  for (const path of ["", "/abs", "C:/file", "../file", "a/../file", "a/./file", "a//file", "a\\..\\file", "a\0b"]) {
    expect(isLiteralWorkspaceFilePath(path)).toBe(false);
  }
});
