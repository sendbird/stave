import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import * as sessionFiles from "../electron/host-service/codex-native-session-files";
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
    expect(sessionFiles.readCodexSessionMeta({ filePath })?.nativeSessionId).toBe(id);
  }
  writeFileSync(filePath, "incomplete\n" + line);
  expect(sessionFiles.readCodexSessionMeta({ filePath })).toBeNull();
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
  const filesByTime = sessionFiles.collectRecentCodexSessionFiles({ rootPath, earliestMtimeMs: 101000 });
  expect(filesByTime.map((file) => file.filePath)).toEqual([files[2], files[1]]);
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

test("pending tabs share one scan per home and stop polling when closed", () => {
  jest.useFakeTimers();
  const homes = [createHome(), createHome()];
  const sessions = new Map<string, TerminalSessionEntry>();
  const discovery = createNativeSessionDiscovery({ sessions });
  const scan = spyOn(sessionFiles, "collectRecentCodexSessionFiles");
  const startedAtMs = Date.now();
  try {
    for (let i = 0; i < 13; i++) {
      const sessionId = String(i);
      sessions.set(sessionId, { nativeSessionId: null, closing: false } as TerminalSessionEntry);
      discovery.startCodexNativeSessionDiscovery({
        sessionId, cwd: process.cwd(), startedAtMs, codexHome: homes[i === 12 ? 1 : 0],
      });
    }
    // Opening many tabs must not synchronously walk history in the launch path.
    expect(scan).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(scan).toHaveBeenCalledTimes(2);
    for (const [i, home] of homes.entries()) {
      const root = path.join(home, "sessions");
      mkdirSync(root);
      writeFileSync(path.join(root, "session.jsonl"), header("home-" + i, startedAtMs));
    }
    scan.mockClear();
    jest.advanceTimersByTime(499);
    expect(sessions.get("12")?.nativeSessionId).toBe("home-1");
    expect(sessions.get("0")?.nativeSessionId).toBe("home-0");
    expect(scan).toHaveBeenCalledTimes(2);
    discovery.releaseNativeSessionClaims("0");
    jest.advanceTimersByTime(500);
    expect(sessions.get("1")?.nativeSessionId).toBe("home-0");
    expect(scan).toHaveBeenCalledTimes(3);
    for (const entry of sessions.values()) entry.disposeNativeSessionDiscovery?.();
    jest.advanceTimersByTime(1000);
    expect(scan).toHaveBeenCalledTimes(3);
  } finally {
    for (const entry of sessions.values()) entry.disposeNativeSessionDiscovery?.();
    scan.mockRestore();
  }
});

test("a shared scan keeps each tab's lookback and retries incomplete headers", () => {
  jest.useFakeTimers();
  const codexHome = createHome();
  const sessions = new Map<string, TerminalSessionEntry>();
  const discovery = createNativeSessionDiscovery({ sessions });
  const now = Date.now();
  try {
    for (const [sessionId, startedAtMs] of [["new", now], ["old", now - 20000]] as const) {
      sessions.set(sessionId, { nativeSessionId: null, closing: false } as TerminalSessionEntry);
      discovery.startCodexNativeSessionDiscovery({ sessionId, cwd: process.cwd(), startedAtMs, codexHome });
    }
    const root = path.join(codexHome, "sessions");
    mkdirSync(root);
    const old = path.join(root, "old.jsonl");
    const fresh = path.join(root, "new.jsonl");
    writeFileSync(old, header("earlier", now - 20000));
    utimesSync(old, new Date(now - 20000), new Date(now - 20000));
    writeFileSync(fresh, "{");
    jest.advanceTimersByTime(500);
    expect(sessions.get("new")?.nativeSessionId).toBeNull();
    expect(sessions.get("old")?.nativeSessionId).toBe("earlier");
    writeFileSync(fresh, header("later", now));
    jest.advanceTimersByTime(500);
    expect(sessions.get("new")?.nativeSessionId).toBe("later");
  } finally {
    for (const entry of sessions.values()) entry.disposeNativeSessionDiscovery?.();
  }
});

test("closing the last tab before its first scan cancels both timers", () => {
  jest.useFakeTimers();
  const entry = { nativeSessionId: null, closing: false } as TerminalSessionEntry;
  const sessions = new Map([["quick", entry]]);
  const discovery = createNativeSessionDiscovery({ sessions });
  const scan = spyOn(sessionFiles, "collectRecentCodexSessionFiles");
  try {
    discovery.startCodexNativeSessionDiscovery({
      sessionId: "quick", cwd: process.cwd(), startedAtMs: Date.now(), codexHome: createHome(),
    });
    entry.disposeNativeSessionDiscovery?.();
    jest.advanceTimersByTime(1500);
    expect(scan).not.toHaveBeenCalled();
  } finally {
    entry.disposeNativeSessionDiscovery?.();
    scan.mockRestore();
  }
});
