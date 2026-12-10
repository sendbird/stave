import { expect, test } from "bun:test";
import type { WorkspacePlanFileMove } from "../electron/shared/workspace-plan-archive";
import {
  WorkspaceInformationResetAbortedError,
  runWorkspaceInformationReset,
  undoWorkspaceInformationReset,
  type WorkspaceInformationResetDeps,
} from "../src/components/layout/workspace-information-reset-action";
import {
  createEmptyWorkspaceInformation,
  createWorkspaceJiraIssue,
  type WorkspaceInformationState,
} from "../src/lib/workspace-information";
import type {
  WorkspaceResumeBrief,
  WorkspaceResumeBriefDraft,
} from "../src/lib/workspace-resume-brief";

const brief = { marker: "brief" } as unknown as WorkspaceResumeBrief;
const draft = { marker: "draft" } as unknown as WorkspaceResumeBriefDraft;
const moves: WorkspacePlanFileMove[] = [
  { from: ".stave/context/plans/a.md", to: ".stave/context/plans/archive/t/a.md" },
  { from: ".stave/context/plans/b.md", to: ".stave/context/plans/archive/t/b.md" },
];

function buildState(): WorkspaceInformationState {
  const jira = createWorkspaceJiraIssue();
  return {
    ...createEmptyWorkspaceInformation(),
    todos: [{ id: "t1", text: "todo", completed: false }],
    notes: "keep me",
    resumeBrief: brief,
    jiraIssues: [jira],
    intentAnchorIds: [jira.id],
  };
}

function createHarness(options: {
  archiveOk?: boolean;
  skipped?: WorkspacePlanFileMove[];
  activeWorkspaceId?: string;
} = {}) {
  const calls: string[] = [];
  let information = buildState();
  let savedDraft: WorkspaceResumeBriefDraft | null = draft;
  const harness = {
    calls,
    activeWorkspaceId: options.activeWorkspaceId ?? "ws-1",
    get information() {
      return information;
    },
    get savedDraft() {
      return savedDraft;
    },
    deps: {
      getActiveWorkspaceId: () => harness.activeWorkspaceId,
      updateWorkspaceInformation: (updater) => {
        calls.push("updateWorkspaceInformation");
        information = updater(information);
      },
      clearWorkspaceIntentCompliance: (workspaceId) => {
        calls.push(`clearWorkspaceIntentCompliance:${workspaceId}`);
      },
      notifyWorkspacePlansChanged: () => {
        calls.push("notifyWorkspacePlansChanged");
      },
      archiveWorkspacePlans: async (rootPath) => {
        calls.push(`archiveWorkspacePlans:${rootPath}`);
        return options.archiveOk === false
          ? { ok: false as const, stderr: "boom" }
          : { ok: true as const, archiveDirectory: "archive/t", moves };
      },
      restoreWorkspacePlans: async (rootPath, restoreMoves) => {
        calls.push(`restoreWorkspacePlans:${rootPath}:${restoreMoves.length}`);
        const skipped = options.skipped ?? [];
        return {
          ok: true as const,
          restored: restoreMoves.filter((move) => !skipped.includes(move)),
          skipped,
        };
      },
      loadDirectionDraft: async (workspaceId) => {
        calls.push(`loadDirectionDraft:${workspaceId}`);
        return savedDraft;
      },
      saveDirectionDraft: async (workspaceId, next) => {
        calls.push(`saveDirectionDraft:${workspaceId}:${next === null ? "null" : "draft"}`);
        savedDraft = next;
      },
      notifyDirectionDraftChanged: (workspaceId) => {
        calls.push(`notifyDirectionDraftChanged:${workspaceId}`);
      },
    } satisfies WorkspaceInformationResetDeps,
  };
  return harness;
}

test("archives plans, clears the direction draft and resets state", async () => {
  const harness = createHarness();
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo", "direction", "jira"],
    includePlans: true,
    deps: harness.deps,
  });

  expect(outcome.planArchiveFailed).toBe(false);
  expect(outcome.planMoves).toEqual(moves);
  expect(outcome.directionDraft).toBe(draft);
  expect(harness.savedDraft).toBeNull();
  expect(harness.information.todos).toEqual([]);
  expect(harness.information.resumeBrief).toBeNull();
  expect(harness.information.jiraIssues).toEqual([]);
  expect(harness.information.notes).toBe("keep me");
  expect(harness.calls).toEqual([
    "archiveWorkspacePlans:/repo",
    "loadDirectionDraft:ws-1",
    "saveDirectionDraft:ws-1:null",
    "notifyDirectionDraftChanged:ws-1",
    "updateWorkspaceInformation",
    "clearWorkspaceIntentCompliance:ws-1",
    "notifyWorkspacePlansChanged",
  ]);
});

test("undo restores state, draft and plan files", async () => {
  const harness = createHarness({ skipped: [moves[1]!] });
  const before = harness.information;
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo", "direction", "jira"],
    includePlans: true,
    deps: harness.deps,
  });
  harness.calls.length = 0;

  const result = await undoWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    outcome,
    deps: harness.deps,
  });

  expect(result).toEqual({ skippedPlans: 1, stateRestored: true, planRestoreFailed: false });
  expect(harness.information.todos).toEqual(before.todos);
  expect(harness.information.resumeBrief).toBe(brief);
  expect(harness.information.jiraIssues).toEqual(before.jiraIssues);
  expect(harness.information.intentAnchorIds).toEqual(before.intentAnchorIds);
  expect(harness.savedDraft).toBe(draft);
  expect(harness.calls).toContain("restoreWorkspacePlans:/repo:2");
  expect(harness.calls.at(-1)).toBe("notifyWorkspacePlansChanged");
});

test("undo leaves the state alone when another workspace is active", async () => {
  const harness = createHarness();
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo"],
    includePlans: true,
    deps: harness.deps,
  });
  harness.activeWorkspaceId = "ws-2";
  harness.calls.length = 0;

  const result = await undoWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    outcome,
    deps: harness.deps,
  });

  expect(result.stateRestored).toBe(false);
  expect(harness.calls).not.toContain("updateWorkspaceInformation");
  expect(harness.calls).toContain("restoreWorkspacePlans:/repo:2");
});

test("continues the state reset when plan archiving fails", async () => {
  const harness = createHarness({ archiveOk: false });
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo"],
    includePlans: true,
    deps: harness.deps,
  });

  expect(outcome.planArchiveFailed).toBe(true);
  expect(outcome.planMoves).toEqual([]);
  expect(harness.information.todos).toEqual([]);
  expect(harness.calls).not.toContain("loadDirectionDraft:ws-1");
});

test("does not call the plan archive when plans are not selected", async () => {
  const harness = createHarness();
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["note"],
    includePlans: false,
    deps: harness.deps,
  });

  expect(outcome.planArchiveFailed).toBe(false);
  expect(harness.calls.some((call) => call.startsWith("archiveWorkspacePlans"))).toBe(false);
  expect(harness.calls).not.toContain("notifyWorkspacePlansChanged");
  expect(harness.information.notes).toBe("");
  // Anchors on Jira survive a Notes-only reset, so the verdict stays.
  expect(harness.calls).not.toContain("clearWorkspaceIntentCompliance:ws-1");
});

test("stops before touching the state when the workspace changed", async () => {
  const harness = createHarness();
  harness.deps.archiveWorkspacePlans = async () => {
    harness.activeWorkspaceId = "ws-2";
    return { ok: true as const, archiveDirectory: "archive/t", moves };
  };

  await expect(
    runWorkspaceInformationReset({
      workspaceId: "ws-1",
      workspacePath: "/repo",
      sections: ["todo", "direction"],
      includePlans: true,
      deps: harness.deps,
    }),
  ).rejects.toThrow();
  expect(harness.information.todos).toHaveLength(1);
  expect(harness.savedDraft).toBe(draft);
  expect(harness.calls).toContain("restoreWorkspacePlans:/repo:2");
});

test("flags a direction draft that could not be cleared", async () => {
  const harness = createHarness();
  harness.deps.saveDirectionDraft = async () => {
    throw new Error("storage down");
  };
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });

  expect(outcome.directionDraftClearFailed).toBe(true);
  expect(harness.information.resumeBrief).toBeNull();
});

test("flags a direction draft that could not be read", async () => {
  const harness = createHarness();
  harness.deps.loadDirectionDraft = async () => {
    throw new Error("storage down");
  };
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });

  expect(outcome.directionDraftClearFailed).toBe(true);
  expect(harness.savedDraft).toBe(draft);
});

test("puts plans and the draft back when the state update throws", async () => {
  const harness = createHarness();
  harness.deps.updateWorkspaceInformation = () => {
    throw new Error("store failed");
  };

  const error = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo", "direction"],
    includePlans: true,
    deps: harness.deps,
  }).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(WorkspaceInformationResetAbortedError);
  expect((error as WorkspaceInformationResetAbortedError).reason).toBe("failed");
  expect((error as WorkspaceInformationResetAbortedError).rollbackFailed).toBe(false);
  expect(harness.calls).toContain("restoreWorkspacePlans:/repo:2");
  expect(harness.savedDraft).toBe(draft);
});

test("reports a failed rollback when the workspace changed", async () => {
  const harness = createHarness();
  harness.deps.archiveWorkspacePlans = async () => {
    harness.activeWorkspaceId = "ws-2";
    return { ok: true as const, archiveDirectory: "archive/t", moves };
  };
  harness.deps.restoreWorkspacePlans = async () => ({ ok: false as const, stderr: "boom" });

  const error = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["todo"],
    includePlans: true,
    deps: harness.deps,
  }).catch((caught: unknown) => caught);

  expect(error).toBeInstanceOf(WorkspaceInformationResetAbortedError);
  expect((error as WorkspaceInformationResetAbortedError).reason).toBe("workspaceChanged");
  expect((error as WorkspaceInformationResetAbortedError).rollbackFailed).toBe(true);
});

test("undo keeps a draft written after the reset", async () => {
  const harness = createHarness();
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });
  const newer = { marker: "newer" } as unknown as WorkspaceResumeBriefDraft;
  await harness.deps.saveDirectionDraft("ws-1", newer);

  await undoWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    outcome,
    deps: harness.deps,
  });

  expect(harness.savedDraft).toBe(newer);
  expect(harness.information.resumeBrief).toBe(brief);
});

test("a plans-only reset leaves the panel state untouched", async () => {
  const harness = createHarness();
  const before = harness.information;
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: [],
    includePlans: true,
    deps: harness.deps,
  });

  expect(harness.information).toBe(before);
  expect(harness.calls).not.toContain("updateWorkspaceInformation");
  expect(outcome.snapshot.sections).toEqual([]);
  expect(outcome.planMoves).toEqual(moves);
});

test("the editor is told to reload the draft on reset, undo and rollback", async () => {
  const harness = createHarness();
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });
  const resetCalls = [...harness.calls];
  expect(resetCalls.indexOf("notifyDirectionDraftChanged:ws-1")).toBeGreaterThan(
    resetCalls.indexOf("saveDirectionDraft:ws-1:null"),
  );

  harness.calls.length = 0;
  await undoWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    outcome,
    deps: harness.deps,
  });
  expect(harness.calls.slice(-1)).toEqual(["notifyDirectionDraftChanged:ws-1"]);
  expect(harness.calls).toContain("saveDirectionDraft:ws-1:draft");

  const aborting = createHarness();
  aborting.deps.updateWorkspaceInformation = () => {
    throw new Error("boom");
  };
  await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: aborting.deps,
  }).catch(() => {});
  expect(aborting.savedDraft).toBe(draft);
  expect(
    aborting.calls.filter((call) => call === "notifyDirectionDraftChanged:ws-1"),
  ).toHaveLength(2);
  expect(aborting.calls.at(-1)).toBe("notifyDirectionDraftChanged:ws-1");
});

test("no reload is requested when there was no stored draft", async () => {
  const harness = createHarness();
  await harness.deps.saveDirectionDraft("ws-1", null);
  harness.calls.length = 0;
  await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });
  expect(harness.calls).not.toContain("notifyDirectionDraftChanged:ws-1");
});

test("a draft-only Direction reset clears the draft and undo brings it back", async () => {
  const harness = createHarness();
  harness.deps.updateWorkspaceInformation((current) => ({ ...current, resumeBrief: null }));
  const outcome = await runWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    sections: ["direction"],
    includePlans: false,
    deps: harness.deps,
  });
  expect(outcome.directionDraft).toBe(draft);
  expect(harness.savedDraft).toBeNull();

  await undoWorkspaceInformationReset({
    workspaceId: "ws-1",
    workspacePath: "/repo",
    outcome,
    deps: harness.deps,
  });
  expect(harness.savedDraft).toBe(draft);
  expect(harness.information.resumeBrief).toBeNull();
});
