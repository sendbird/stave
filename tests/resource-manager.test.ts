import { expect, test } from "bun:test";
import {
  shouldShowResourceWorkspace,
  taskMemoryRows,
  type ResourceProcess,
} from "@/lib/performance/resource-manager";

const process = (
  workspaceId: string,
  rssBytes: number,
): ResourceProcess => ({
  pid: 1,
  label: "provider",
  rssBytes,
  cpu: null,
  owners: [{ workspaceId, active: true }],
});

test("hides idle workspaces that have no attributed RSS or Lens page", () => {
  expect(
    shouldShowResourceWorkspace({
      workspaceId: "idle",
      activeWorkspaceId: "current",
      processes: [process("current", 80 * 1024 ** 2)],
      lensWorkspaceIds: ["current"],
    }),
  ).toBe(false);
});

test("keeps the current workspace even when it has no footprint yet", () => {
  expect(
    shouldShowResourceWorkspace({
      workspaceId: "current",
      activeWorkspaceId: "current",
      processes: [],
      lensWorkspaceIds: [],
    }),
  ).toBe(true);
});

test("keeps workspaces that still hold RSS or a Lens page", () => {
  expect(
    shouldShowResourceWorkspace({
      workspaceId: "settled",
      activeWorkspaceId: "current",
      processes: [process("settled", 40 * 1024 ** 2)],
      lensWorkspaceIds: [],
    }),
  ).toBe(true);
  expect(
    shouldShowResourceWorkspace({
      workspaceId: "lens-only",
      activeWorkspaceId: "current",
      processes: [],
      lensWorkspaceIds: ["lens-only"],
    }),
  ).toBe(true);
});

test("does not treat a zero-RSS owner as a memory consumer", () => {
  expect(
    shouldShowResourceWorkspace({
      workspaceId: "empty",
      activeWorkspaceId: "current",
      processes: [process("empty", 0)],
      lensWorkspaceIds: [],
    }),
  ).toBe(false);
});

test("task memory counts one PID once, with shared owners across workspaces and services", () => {
  const a = { workspaceId: "one", taskId: "same", active: true };
  const b = { workspaceId: "two", taskId: "same", active: false };
  const base = { label: "provider", cpu: null, rssBytes: 10 };
  const single = { ...base, pid: 1, owners: [a, a] };
  const rows = taskMemoryRows([
    single, single,
    { ...base, pid: 2, owners: [a, b, b] },
    { ...base, pid: 3, owners: [a, { workspaceId: "one", active: true }] },
    { ...base, pid: 4, owners: [b] },
    { ...base, pid: 5 },
  ], new Set([4]));
  expect(rows).toMatchObject([
    { workspaceId: "one", attributed: 10, shared: 20 },
    { workspaceId: "two", attributed: 0, shared: 20 },
  ]);
});
