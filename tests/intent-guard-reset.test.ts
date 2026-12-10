import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { AppState } from "@/store/app-store.types";
import type { TurnIntentComplianceResult } from "@/lib/source-control-review";
import {
  createEmptyWorkspaceInformation,
  type WorkspaceInformationState,
} from "@/lib/workspace-information";

const saveDirectionDraft = mock(async (_id: string, _draft: unknown) => {});
mock.module("@/lib/workspace-direction-draft-client", () => ({
  saveDirectionDraft,
  loadDirectionDraft: async () => null,
}));

const { createTaskCoreActions } = await import(
  "@/store/app-store-task-core-actions"
);

const verdict = { status: "aligned" } as unknown as TurnIntentComplianceResult;
const brief = { summary: "x" } as unknown as WorkspaceInformationState["resumeBrief"];

function harness(state: Record<string, unknown>) {
  const clear = mock((_args: { workspaceId: string }) => {});
  const full = { ...state, clearWorkspaceIntentCompliance: clear } as unknown as AppState;
  const set = ((updater: unknown) => {
    const patch =
      typeof updater === "function"
        ? (updater as (s: AppState) => Partial<AppState>)(full)
        : (updater as Partial<AppState>);
    Object.assign(full, patch);
  }) as never;
  const actions = createTaskCoreActions({
    set,
    get: () => full,
    incrementWorkspaceSnapshotVersion: () => 1,
  } as never);
  return { actions, clear, full };
}

const withAnchor = (): WorkspaceInformationState => ({
  ...createEmptyWorkspaceInformation(),
  intentAnchorIds: ["a"],
});

describe("clearWorkspaceIntentCompliance", () => {
  test("clearWorkspaceIntentCompliance removes the verdict for that workspace only", async () => {
    const { createClearWorkspaceIntentCompliance } = await import(
      "@/store/intent-guard-runtime"
    );
    const state = {
      turnIntentComplianceByWorkspace: { w1: verdict, w2: verdict },
    } as unknown as AppState;
    const retained = new Map([["w1", verdict], ["w2", verdict]]);
    const setState = ((u: unknown) =>
      Object.assign(state, (u as (s: AppState) => Partial<AppState>)(state))) as never;
    const clear = createClearWorkspaceIntentCompliance({ setState, retainedByWorkspace: retained });
    clear({ workspaceId: "w1" });
    expect(Object.keys(state.turnIntentComplianceByWorkspace)).toEqual(["w2"]);
    expect([...retained.keys()]).toEqual(["w2"]);
    const before = state.turnIntentComplianceByWorkspace;
    clear({ workspaceId: "w1" });
    expect(state.turnIntentComplianceByWorkspace).toBe(before);
  });
});

describe("external information update clears intent state", () => {
  beforeEach(() => saveDirectionDraft.mockClear());

  test("external update that empties intent anchors clears the verdict", () => {
    const h = harness({ activeWorkspaceId: "w1", workspaceInformation: withAnchor(), workspaceRuntimeCacheById: {} });
    h.actions.applyExternalWorkspaceInformationUpdate({
      workspaceId: "w1",
      workspaceInformation: createEmptyWorkspaceInformation(),
    });
    expect(h.clear).toHaveBeenCalledWith({ workspaceId: "w1" });
  });

  test("external update that keeps an anchor leaves the verdict", () => {
    const h = harness({ activeWorkspaceId: "w1", workspaceInformation: withAnchor(), workspaceRuntimeCacheById: {} });
    h.actions.applyExternalWorkspaceInformationUpdate({
      workspaceId: "w1",
      workspaceInformation: withAnchor(),
    });
    expect(h.clear).not.toHaveBeenCalled();
  });

  test("uses the cached workspace as previous state for a background workspace", () => {
    const h = harness({
      activeWorkspaceId: "w1",
      workspaceInformation: createEmptyWorkspaceInformation(),
      workspaceRuntimeCacheById: { w2: { workspaceInformation: withAnchor() } },
    });
    h.actions.applyExternalWorkspaceInformationUpdate({
      workspaceId: "w2",
      workspaceInformation: createEmptyWorkspaceInformation(),
    });
    expect(h.clear).toHaveBeenCalledWith({ workspaceId: "w2" });
  });

  test("unknown previous state clears nothing", () => {
    const h = harness({ activeWorkspaceId: "w1", workspaceInformation: withAnchor(), workspaceRuntimeCacheById: {} });
    h.actions.applyExternalWorkspaceInformationUpdate({
      workspaceId: "other",
      workspaceInformation: { ...createEmptyWorkspaceInformation(), resumeBrief: null },
    });
    expect(h.clear).not.toHaveBeenCalled();
    expect(saveDirectionDraft).not.toHaveBeenCalled();
  });

  test("external update that nulls resumeBrief clears the direction draft", () => {
    const h = harness({
      activeWorkspaceId: "w1",
      workspaceInformation: { ...createEmptyWorkspaceInformation(), resumeBrief: brief },
      workspaceRuntimeCacheById: {},
    });
    h.actions.applyExternalWorkspaceInformationUpdate({
      workspaceId: "w1",
      workspaceInformation: { ...createEmptyWorkspaceInformation(), resumeBrief: null },
    });
    expect(saveDirectionDraft).toHaveBeenCalledWith("w1", null);
  });
});
