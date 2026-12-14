import type {
  WorkspaceInformationState,
  WorkspaceTurnSummary,
} from "./workspace-information";

export const WORKSPACE_INFORMATION_RESET_SECTIONS = [
  "todo",
  "note",
  "direction",
  "github",
  "jira",
  "crane",
  "confluence",
  "storybook",
  "amplify",
  "slack",
  "figma",
  "custom",
] as const;

export type WorkspaceInformationResetSection =
  (typeof WORKSPACE_INFORMATION_RESET_SECTIONS)[number];

const SECTION_FIELD = {
  todo: "todos",
  note: "notes",
  direction: "resumeBrief",
  github: "linkedPullRequests",
  jira: "jiraIssues",
  crane: "craneIssues",
  confluence: "confluencePages",
  storybook: "storybookResources",
  amplify: "amplifyLinks",
  slack: "slackThreads",
  figma: "figmaResources",
  custom: "customFields",
} as const satisfies Record<
  WorkspaceInformationResetSection,
  keyof WorkspaceInformationState
>;

/** Sections whose items can be pinned as intent anchors. */
const RESOURCE_SECTIONS = [
  "jira",
  "crane",
  "confluence",
  "figma",
  "storybook",
  "github",
  "amplify",
  "slack",
] as const satisfies readonly WorkspaceInformationResetSection[];

type IdItem = { id: string };

function readItems(
  state: WorkspaceInformationState,
  section: WorkspaceInformationResetSection,
): IdItem[] {
  const value = state[SECTION_FIELD[section]];
  return Array.isArray(value) ? (value as IdItem[]) : [];
}

export function countWorkspaceInformationResetItems(
  state: WorkspaceInformationState,
): Record<WorkspaceInformationResetSection, number> {
  const counts = {} as Record<WorkspaceInformationResetSection, number>;
  for (const section of WORKSPACE_INFORMATION_RESET_SECTIONS) {
    if (section === "note") {
      counts.note = state.notes.trim() ? 1 : 0;
    } else if (section === "direction") {
      counts.direction = state.resumeBrief ? 1 : 0;
    } else {
      counts[section] = readItems(state, section).length;
    }
  }
  return counts;
}

export interface WorkspaceInformationResetSnapshot {
  sections: WorkspaceInformationResetSection[];
  previous: Partial<WorkspaceInformationState>;
  removedAnchorIds: string[];
  turnSummary: WorkspaceTurnSummary | null | undefined;
}

export function resetWorkspaceInformationState(args: {
  state: WorkspaceInformationState;
  sections: readonly WorkspaceInformationResetSection[];
}): {
  state: WorkspaceInformationState;
  snapshot: WorkspaceInformationResetSnapshot;
  anchorsCleared: boolean;
} {
  const { state } = args;
  const sections = WORKSPACE_INFORMATION_RESET_SECTIONS.filter((section) =>
    args.sections.includes(section),
  );
  const previous: Record<string, unknown> = {};
  const next: Record<string, unknown> = { ...state };
  const resetIds = new Set<string>();

  for (const section of sections) {
    const field = SECTION_FIELD[section];
    previous[field] = state[field];
    if (section === "note") {
      next[field] = "";
    } else if (section === "direction") {
      next[field] = null;
    } else {
      next[field] = [];
    }
    if ((RESOURCE_SECTIONS as readonly string[]).includes(section)) {
      for (const item of readItems(state, section)) {
        resetIds.add(item.id);
      }
    }
  }

  const anchorsBefore = state.intentAnchorIds ?? [];
  const removedAnchorIds = anchorsBefore.filter((id) => resetIds.has(id));
  const anchorsAfter = anchorsBefore.filter((id) => !resetIds.has(id));
  next.intentAnchorIds = anchorsAfter;
  next.turnSummary = null;

  return {
    state: next as unknown as WorkspaceInformationState,
    snapshot: {
      sections,
      previous: previous as Partial<WorkspaceInformationState>,
      removedAnchorIds,
      turnSummary: state.turnSummary,
    },
    anchorsCleared: anchorsBefore.length > 0 && anchorsAfter.length === 0,
  };
}

export function restoreWorkspaceInformationReset(args: {
  current: WorkspaceInformationState;
  snapshot: WorkspaceInformationResetSnapshot;
}): WorkspaceInformationState {
  const { current, snapshot } = args;
  const next: Record<string, unknown> = { ...current };
  const previous = snapshot.previous as Record<string, unknown>;

  for (const section of snapshot.sections) {
    const field = SECTION_FIELD[section];
    if (!(field in previous)) {
      continue;
    }
    const before = previous[field];
    if (section === "note") {
      const old = typeof before === "string" ? before : "";
      next[field] = [old, current.notes].filter((part) => part).join("\n");
    } else if (section === "direction") {
      next[field] = current.resumeBrief ?? before ?? null;
    } else {
      const oldItems = Array.isArray(before) ? (before as IdItem[]) : [];
      const oldIds = new Set(oldItems.map((item) => item.id));
      const added = readItems(current, section).filter(
        (item) => !oldIds.has(item.id),
      );
      next[field] = [...oldItems, ...added];
    }
  }

  if (snapshot.removedAnchorIds.length > 0) {
    const anchors = current.intentAnchorIds ?? [];
    next.intentAnchorIds = [
      ...anchors,
      ...snapshot.removedAnchorIds.filter((id) => !anchors.includes(id)),
    ];
  }

  if (current.turnSummary == null && snapshot.turnSummary) {
    next.turnSummary = snapshot.turnSummary;
  }

  return next as unknown as WorkspaceInformationState;
}
