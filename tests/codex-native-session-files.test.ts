import { afterEach, expect, jest, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  collectRecentCodexSessionFiles,
  readCodexSessionMeta,
} from "../electron/host-service/codex-native-session-files";
import { createNativeSessionDiscovery } from "../electron/host-service/native-session-discovery";
import type { TerminalSessionEntry } from "../electron/host-service/terminal-session-entry";

const roots: string[] = [];
function createHome() {
  const root = mkdtempSync(path.join(tmpdir(), "session-discovery-"));
  roots.push(root);
  return root;
}

afterEach(() => {
  jest.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function header(id: string, timestamp: number) {
  return JSON.stringify({
    type: "session_meta",
    payload: { id, cwd: process.cwd(), timestamp: new Date(timestamp).toISOString() },
  });
}

test("reads only the first record, including long UTF-8 headers and an unterminated last line", () => {
  const filePath = path.join(createHome(), "session.jsonl");
  const id = "한😀".repeat(15000);
  const line = header(id, Date.now());
  for (const content of [line, line + "\r\n" + "x".repeat(100000)]) {
    writeFileSync(filePath, content);
    expect(readCodexSessionMeta({ filePath })?.nativeSessionId).toBe(id);
  }
  writeFileSync(filePath, "incomplete\n" + line);
  expect(readCodexSessionMeta({ filePath })).toBeNull();
});

test("filters old candidates and orders nested files by modification time", () => {
  const rootPath = createHome();
  mkdirSync(path.join(rootPath, "nested"));
  const files = ["old.jsonl", "nested/a.jsonl", "b.jsonl", "ignore.txt"].map((name, i) => {
    const file = path.join(rootPath, name);
    writeFileSync(file, "");
    utimesSync(file, 100 + i, 100 + i);
    return file;
  });
  expect(collectRecentCodexSessionFiles({ rootPath, earliestMtimeMs: 101000 })).toEqual([files[2], files[1]]);
});

test("a first launch discovers a late session directory without two tabs claiming the same id", () => {
  jest.useFakeTimers();
  const codexHome = createHome();
  const sessions = new Map<string, TerminalSessionEntry>();
  const discovery = createNativeSessionDiscovery({ sessions });
  const startedAtMs = Date.now();
  try {
    for (const sessionId of ["one", "two"]) {
      sessions.set(sessionId, { nativeSessionId: null, closing: false } as TerminalSessionEntry);
      discovery.startCodexNativeSessionDiscovery({ sessionId, cwd: process.cwd(), startedAtMs, codexHome });
    }
    const root = path.join(codexHome, "sessions");
    mkdirSync(root);
    writeFileSync(path.join(root, "new.jsonl"), header("fresh", startedAtMs));
    jest.advanceTimersByTime(1000);
    expect([...sessions.values()].map((entry) => entry.nativeSessionId).filter(Boolean)).toEqual(["fresh"]);
  } finally {
    for (const entry of sessions.values()) entry.disposeNativeSessionDiscovery?.();
  }
});
