import { expect, test } from "bun:test";
import {
  createEmptyWorkspaceInformation,
  createWorkspaceFigmaResource,
  createWorkspaceJiraIssue,
  createWorkspaceInfoCustomField,
  type WorkspaceInformationState,
  type WorkspaceTurnSummary,
} from "../src/lib/workspace-information";
import type { WorkspaceResumeBrief } from "../src/lib/workspace-resume-brief";
import {
  WORKSPACE_INFORMATION_RESET_SECTIONS,
  countWorkspaceInformationResetItems,
  resetWorkspaceInformationState,
  restoreWorkspaceInformationReset,
} from "../src/lib/workspace-information-reset";

const turnSummary: WorkspaceTurnSummary = {
  turnId: "t1",
  taskId: "task1",
  taskTitle: "Task",
  generatedAt: "2026-01-01T00:00:00.000Z",
  model: "m",
  requestSummary: "req",
  workSummary: "work",
};

const brief = { marker: "brief" } as unknown as WorkspaceResumeBrief;

function todo(id: string) {
  return { id, text: id, completed: false };
}

function buildState(): WorkspaceInformationState {
  return {
    ...createEmptyWorkspaceInformation(),
    todos: [todo("a"), todo("b")],
    jiraIssues: [createWorkspaceJiraIssue()],
    notes: "x",
  };
}

test("resets only the selected sections", () => {
  const result = resetWorkspaceInformationState({
    state: buildState(),
    sections: ["todo"],
  });
  expect(result.state.todos).toEqual([]);
  expect(result.state.jiraIssues).toHaveLength(1);
  expect(result.state.notes).toBe("x");
});

test("always clears turnSummary and prunes anchors of reset resources", () => {
  const jira = createWorkspaceJiraIssue();
  const figma = createWorkspaceFigmaResource();
  const state: WorkspaceInformationState = {
    ...createEmptyWorkspaceInformation(),
    jiraIssues: [jira],
    figmaResources: [figma],
    intentAnchorIds: [jira.id, figma.id],
    turnSummary,
  };
  const partial = resetWorkspaceInformationState({ state, sections: ["jira"] });
  expect(partial.state.intentAnchorIds).toEqual([figma.id]);
  expect(partial.state.turnSummary).toBeNull();
  expect(partial.anchorsCleared).toBe(false);
  expect(partial.snapshot.removedAnchorIds).toEqual([jira.id]);
  expect(partial.snapshot.turnSummary).toEqual(turnSummary);

  const full = resetWorkspaceInformationState({
    state,
    sections: ["jira", "figma"],
  });
  expect(full.state.intentAnchorIds).toEqual([]);
  expect(full.anchorsCleared).toBe(true);
});

test("direction reset sets resumeBrief to null", () => {
  const { state } = resetWorkspaceInformationState({
    state: { ...buildState(), resumeBrief: brief },
    sections: ["direction"],
  });
  expect(state.resumeBrief).toBeNull();
});

test("custom reset removes field definitions", () => {
  const { state } = resetWorkspaceInformationState({
    state: {
      ...buildState(),
      customFields: [createWorkspaceInfoCustomField({ type: "text" })],
    },
    sections: ["custom"],
  });
  expect(state.customFields).toEqual([]);
});

test("restore merges items added after reset", () => {
  const { state, snapshot } = resetWorkspaceInformationState({
    state: buildState(),
    sections: ["todo"],
  });
  const restored = restoreWorkspaceInformationReset({
    current: { ...state, todos: [todo("c")] },
    snapshot,
  });
  expect(restored.todos.map((t) => t.id)).toEqual(["a", "b", "c"]);
});

test("restore drops current items whose id matches a previous item", () => {
  const { state, snapshot } = resetWorkspaceInformationState({
    state: buildState(),
    sections: ["todo"],
  });
  const restored = restoreWorkspaceInformationReset({
    current: { ...state, todos: [todo("a"), todo("c")] },
    snapshot,
  });
  expect(restored.todos.map((t) => t.id)).toEqual(["a", "b", "c"]);
});

test("restore appends notes written after reset", () => {
  const base = { ...buildState(), notes: "old" };
  const { state, snapshot } = resetWorkspaceInformationState({
    state: base,
    sections: ["note"],
  });
  expect(
    restoreWorkspaceInformationReset({
      current: { ...state, notes: "new" },
      snapshot,
    }).notes,
  ).toBe("old\nnew");
  expect(restoreWorkspaceInformationReset({ current: state, snapshot }).notes).toBe(
    "old",
  );
});

test("restore keeps a resumeBrief written after reset", () => {
  const { state, snapshot } = resetWorkspaceInformationState({
    state: { ...buildState(), resumeBrief: brief },
    sections: ["direction"],
  });
  const newer = { marker: "newer" } as unknown as WorkspaceResumeBrief;
  expect(
    restoreWorkspaceInformationReset({
      current: { ...state, resumeBrief: newer },
      snapshot,
    }).resumeBrief,
  ).toBe(newer);
  expect(
    restoreWorkspaceInformationReset({ current: state, snapshot }).resumeBrief,
  ).toBe(brief);
});

test("restore does not touch sections that were not reset", () => {
  const { state, snapshot } = resetWorkspaceInformationState({
    state: buildState(),
    sections: ["todo"],
  });
  const current = { ...state, notes: "changed", jiraIssues: [] };
  const restored = restoreWorkspaceInformationReset({ current, snapshot });
  expect(restored.notes).toBe("changed");
  expect(restored.jiraIssues).toEqual([]);
});

test("restore re-adds removed anchor ids without duplicates", () => {
  const jira = createWorkspaceJiraIssue();
  const { state, snapshot } = resetWorkspaceInformationState({
    state: {
      ...createEmptyWorkspaceInformation(),
      jiraIssues: [jira],
      intentAnchorIds: [jira.id],
    },
    sections: ["jira"],
  });
  const restored = restoreWorkspaceInformationReset({ current: state, snapshot });
  expect(restored.intentAnchorIds).toEqual([jira.id]);
  const again = restoreWorkspaceInformationReset({
    current: { ...state, intentAnchorIds: [jira.id] },
    snapshot,
  });
  expect(again.intentAnchorIds).toEqual([jira.id]);
});

test("restore brings back turnSummary only if current is null/undefined", () => {
  const { state, snapshot } = resetWorkspaceInformationState({
    state: { ...buildState(), turnSummary },
    sections: ["todo"],
  });
  expect(
    restoreWorkspaceInformationReset({ current: state, snapshot }).turnSummary,
  ).toEqual(turnSummary);
  const newer = { ...turnSummary, turnId: "t2" };
  expect(
    restoreWorkspaceInformationReset({
      current: { ...state, turnSummary: newer },
      snapshot,
    }).turnSummary,
  ).toEqual(newer);
});

test("countWorkspaceInformationResetItems returns zeros for the default state", () => {
  const counts = countWorkspaceInformationResetItems(
    createEmptyWorkspaceInformation(),
  );
  for (const section of WORKSPACE_INFORMATION_RESET_SECTIONS) {
    expect(counts[section]).toBe(0);
  }
  const filled = countWorkspaceInformationResetItems({
    ...buildState(),
    resumeBrief: brief,
  });
  expect(filled.todo).toBe(2);
  expect(filled.note).toBe(1);
  expect(filled.direction).toBe(1);
  expect(filled.jira).toBe(1);
});
