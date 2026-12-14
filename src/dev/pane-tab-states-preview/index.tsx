import { applyAppLocale, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { useLayoutEffect, useState } from "react";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { PaneTabChip } from "@/components/panes/PaneTabChip";
import { TooltipProvider } from "@/components/ui";
import { buildPanePanelId, type PaneSurfaceDescriptor } from "@/lib/panes/types";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import type { ProviderId } from "@/lib/providers/provider.types";
import type { ProviderTurnActivitySnapshot } from "@/lib/providers/turn-status";
import { applyCustomTheme, applyThemeClass, applyUiDensity } from "@/lib/themes/apply";
import { BUILTIN_CUSTOM_THEMES } from "@/lib/themes/builtin-themes";
import { createWorkGraph } from "@/lib/work-graph/work-graph-reducer";
import { buildAgentRunFixtures } from "@/dev/agent-run-preview/agent-run-fixtures";
import { agentRunTaskKey, useAgentRunsStore } from "@/store/agent-runs-store";
import { useAppStore } from "@/store/app.store";
import { useWakeUpsStore, wakeUpTaskKey, type TaskWakeUp } from "@/store/wake-ups-store";
import type { EditorTab, Task } from "@/types/chat";

const params = new URLSearchParams(window.location.search);
const WORKSPACE_ID = "pane-tab-preview";
const READ_MARKS_KEY = "stave:task-read-marks:v1";

interface TaskCase {
  id: string;
  title: string;
  providerId: ProviderId;
  /** Absent: no turn runs. */
  turn?: "working" | "approval" | "user_input" | "stalled";
  unread?: boolean;
  /** An agent run on the task: working, or waiting on the user. */
  run?: "working" | "blocked";
  /** The task's wake-up. */
  wakeUp?: "scheduled" | "paused";
}

/** Task tabs in each run state, plus the read and unsaved marks beside them. */
const TASKS: TaskCase[] = [
  { id: "idle", title: "Docs touch-ups", providerId: "codex" },
  { id: "working", title: "Search index rewrite", providerId: "claude-code", turn: "working" },
  { id: "approval", title: "Persist sidebar state", providerId: "claude-code", turn: "approval" },
  { id: "input", title: "Check the importer", providerId: "codex", turn: "user_input" },
  { id: "stalled", title: "Migrate settings", providerId: "claude-code", turn: "stalled" },
  { id: "unread", title: "Release notes", providerId: "codex", unread: true },
  { id: "supervised", title: "Folio Headless CMS Competitive Analysis", providerId: "claude-code", run: "working", wakeUp: "paused" },
  { id: "watched", title: "Nightly dependency sync", providerId: "codex", run: "blocked", wakeUp: "scheduled" },
];

const EDITOR_TABS = [
  { id: "file:src/search.ts", filePath: "src/search.ts", isDirty: true },
  { id: "file:src/pay.ts", filePath: "src/pay.ts", isDirty: false },
];

function activity(taskId: string, turn: NonNullable<TaskCase["turn"]>, now: number): ProviderTurnActivitySnapshot {
  return {
    turnId: `${taskId}-turn`,
    providerId: "claude-code",
    startedAt: now - 120_000,
    lastEventAt: now - 5_000,
    stalledAt: turn === "stalled" ? now - 60_000 : null,
    pendingInteraction: turn === "approval" || turn === "user_input" ? turn : null,
    workItemsById: {},
    orderedWorkItemIds: [],
    workGraph: createWorkGraph({ turnId: `${taskId}-turn`, providerId: "claude-code", startedAt: now - 120_000 }),
  };
}

function wakeUpFor(taskId: string, state: NonNullable<TaskCase["wakeUp"]>): TaskWakeUp {
  const id = `${taskId}-wake-up`;
  return {
    wakeUp: { id, workspaceId: WORKSPACE_ID, taskId, trigger: { kind: "schedule", schedule: { every: 1, unit: "hours" } } },
    summary: { wakeUpId: id, taskId, triggerKind: "schedule", state, reason: null, nextRunAt: null, occurrenceCount: 0, skippedCount: 0 },
  } as unknown as TaskWakeUp;
}

/** The supervision marks beside a task's title: its agent run and its wake-up. */
function seedSupervision(now: number) {
  const runs = buildAgentRunFixtures(new Date(now - 4 * 60_000));
  const details: Record<string, AgentRunDetail> = {};
  const agentRunIdByTask: Record<string, string> = {};
  const wakeUps: Record<string, TaskWakeUp> = {};
  for (const item of TASKS) {
    const taskId = `${item.id}-task`;
    if (item.run) {
      const fixture = runs[item.run];
      const detail = { ...fixture, agentRun: { ...fixture.agentRun, id: `${taskId}-run`, workspaceId: WORKSPACE_ID, leadTaskId: taskId } };
      details[detail.agentRun.id] = detail;
      agentRunIdByTask[agentRunTaskKey(WORKSPACE_ID, taskId)] = detail.agentRun.id;
    }
    if (item.wakeUp) {
      wakeUps[wakeUpTaskKey(WORKSPACE_ID, taskId)] = wakeUpFor(taskId, item.wakeUp);
    }
  }
  useAgentRunsStore.setState({ workspaceId: WORKSPACE_ID, loadedWorkspaceId: WORKSPACE_ID, details, agentRunIdByTask });
  useWakeUpsStore.setState({ workspaceId: WORKSPACE_ID, byTask: wakeUps });
}

function seed() {
  const now = Date.now();
  const tasks: Task[] = [];
  const activeTurnIdsByTask: Record<string, string> = {};
  const providerTurnActivityByTask: Record<string, ProviderTurnActivitySnapshot | undefined> = {};
  const readMarks: Record<string, boolean> = {};
  for (const item of TASKS) {
    const taskId = `${item.id}-task`;
    tasks.push({ id: taskId, title: item.title, provider: item.providerId, updatedAt: new Date(now).toISOString(), unread: false, archivedAt: null } as Task);
    if (item.turn) {
      activeTurnIdsByTask[taskId] = `${taskId}-turn`;
      providerTurnActivityByTask[taskId] = activity(taskId, item.turn, now);
    }
    if (item.unread) {
      readMarks[JSON.stringify([WORKSPACE_ID, taskId])] = true;
    }
  }
  window.localStorage.setItem(READ_MARKS_KEY, JSON.stringify(readMarks));
  const editorTabs = EDITOR_TABS.map((tab) => ({
    ...tab,
    language: "typescript",
    content: "",
    hasConflict: false,
  })) as EditorTab[];
  useAppStore.setState({
    activeWorkspaceId: WORKSPACE_ID,
    tasks,
    activeTurnIdsByTask,
    providerTurnActivityByTask,
    messagesByTask: {},
    editorTabs,
  });
  seedSupervision(now);
}

/** The slice of Dockview's header api a chip reads. */
function fakeApi(id: string, active: boolean): IDockviewPanelHeaderProps["api"] {
  let title = id;
  return {
    id,
    isActive: active,
    get title() { return title; },
    setTitle: (next: string) => { title = next; },
    onDidActiveChange: () => ({ dispose() {} }),
  } as unknown as IDockviewPanelHeaderProps["api"];
}

function PreviewTab(props: { surface: PaneSurfaceDescriptor; active?: boolean }) {
  const panelId = buildPanePanelId(props.surface);
  const [api] = useState(() => fakeApi(panelId, Boolean(props.active)));
  return (
    <div role="tab" tabIndex={props.active ? 0 : -1} aria-selected={Boolean(props.active)} data-preview-tab={panelId} className={sx(styles.tab, props.active && styles.tabActive)}>
      <PaneTabChip {...({ api, containerApi: undefined, params: {} } as unknown as IDockviewPanelHeaderProps)} />
    </div>
  );
}

/**
 * Task tabs in every run state (idle, working, awaiting approval, awaiting an
 * answer, stalled), an unread task, tasks with agent-run and wake-up marks
 * (one with a title long enough to truncate) and an editor with unsaved edits, drawn
 * with the real `PaneTabChip`. `theme=light|dark|<built-in id>`, `lang=ko`,
 * `density=compact`.
 */
export function PaneTabStatesPreview() {
  useTranslation();
  const builtinTheme = BUILTIN_CUSTOM_THEMES.find((candidate) => candidate.id === params.get("theme")) ?? null;
  const [dark] = useState(() => params.get("theme") !== "light" && (builtinTheme ? builtinTheme.baseMode === "dark" : true));
  const [ready, setReady] = useState(false);
  useLayoutEffect(() => {
    applyAppLocale(params.get("lang") ?? "en");
    applyUiDensity({ density: params.get("density") === "compact" ? "compact" : "regular" });
    seed();
    setReady(true);
  }, []);
  useLayoutEffect(() => {
    applyThemeClass({ enabled: dark });
    applyCustomTheme({ theme: builtinTheme });
  }, [dark, builtinTheme]);
  if (!ready) {
    return null;
  }
  return (
    <TooltipProvider>
      <main className={sx(styles.page)}>
        <div role="tablist" aria-label="Tasks" className={sx(styles.strip)}>
          {TASKS.map((item, index) => (
            <PreviewTab key={item.id} surface={{ kind: "task", taskId: `${item.id}-task` }} active={index === 1} />
          ))}
        </div>
        <div role="tablist" aria-label="Files" className={sx(styles.strip)}>
          {EDITOR_TABS.map((tab) => (
            <PreviewTab key={tab.id} surface={{ kind: "editor", editorTabId: tab.id }} />
          ))}
        </div>
      </main>
    </TooltipProvider>
  );
}

const styles = stylex.create({
  page: {
    backgroundColor: vars["--aui-color-canvas"],
    color: vars["--aui-color-text"],
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-16"],
    minHeight: "100vh",
    padding: vars["--aui-space-24"],
  },
  strip: {
    borderBlockEndColor: vars["--aui-color-border-subtle"],
    borderBlockEndStyle: "solid",
    borderBlockEndWidth: vars["--aui-border-width-hairline"],
    display: "flex",
    flexWrap: "wrap",
    height: "fit-content",
  },
  tab: {
    alignItems: "center",
    display: "flex",
    height: 36,
  },
  tabActive: {
    backgroundColor: vars["--aui-color-surface"],
  },
});
