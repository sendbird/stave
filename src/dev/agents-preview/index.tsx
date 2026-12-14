import { useLayoutEffect, useState } from "react";
import { applyAppLocale } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { AgentsTab } from "@/components/agents/AgentsTab";
import { AgentsView } from "@/components/agents/AgentsView";
import { AgentAvatar } from "@/components/agents/AgentAvatar";
import { AGENT_COLORS } from "@/lib/agents/schema";
import { DeleteAgentDialog } from "@/components/agents/DeleteAgentDialog";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import type { AgentAssignment } from "@/lib/agents/assign";
import { duplicateAgent } from "@/lib/agents/library";
import { BUILTIN_AGENTS, getBuiltinAgent } from "@/lib/agents/starters";
import { EMPTY_BRIDGE_ATTENTION, useBridgeAttentionStore } from "@/store/bridge-attention-store";
import { applyCustomTheme, applyThemeClass, applyUiDensity } from "@/lib/themes/apply";
import { BUILTIN_CUSTOM_THEMES } from "@/lib/themes/builtin-themes";
import { useAppStore } from "@/store/app.store";
import { indexAssignmentsByTask, useAgentAssignmentsStore } from "@/store/agent-assignments-store";
import { useAgentsViewStore } from "@/store/agents-view-store";
import { useAgentsUiStore } from "@/store/agents-ui-store";
/**
 * The Agents tab on the dev preview (`?stavePreview=agents`): one custom
 * agent, a repository with agent files (one refused field, one unreadable
 * file, one id clash with a built-in), and stubbed assign calls.
 * `&theme=dark` or `&theme=<built-in theme id>` renders under that theme;
 * `&surface=1` renders the whole Agents surface (Agents / Workflows / My
 * standards) instead of the tab. `&new=1` opens the New agent dialog,
 * `&edit=1` selects the custom agent, and
 * `&avatars=1` shows every avatar hue at each size (with and without the
 * provider mark), then every built-in agent's icon avatar the same way and an
 * unknown icon id falling back to initials, next to a round person mark, and
 * `&delete=1` opens the delete dialog with a blocking workflow reference.
 * `&edit=ship-ui` opens the workflow agent, whose first stage has a workspace
 * check; `&scripts=empty` or `&scripts=error` changes what its script list
 * reads, and `&lang=ko` renders it in Korean. Use
 * `?stavePreview=kickoff&agent=1` to see the Kickoff dialog with an agent
 * preselected.
 */
const params = new URLSearchParams(window.location.search);

const REPOSITORY_FILES: Record<string, string> = {
  ".claude/agents/release-notes.md":
    "---\nname: Release notes\ndescription: Use when a release needs its notes drafted from merged PRs.\ntools: Read, Grep, Bash\nhooks:\n  PostToolUse: []\n---\nDraft release notes from the merged pull requests since the last tag.\n",
  ".codex/agents/reviewer.toml":
    'name = "reviewer"\ndescription = "Our own reviewer."\ndeveloper_instructions = "Review the diff."\n',
  ".cursor/agents/broken.md": "no frontmatter here",
};

const PREVIEW_ASSIGNMENT: AgentAssignment = {
  id: "assignment-preview-1",
  requestId: "assign:preview-1",
  agentConfigId: "ui-maintainer",
  agentName: "UI maintainer",
  agentContentHash: "preview",
  assignment: "Tighten the spacing of the settings sidebar.\nKeep the keyboard order.",
  providerId: "claude-code",
  model: null,
  repositoryPath: "/tmp/preview-repo",
  workspaceMode: "new-worktree",
  workspaceId: "preview-workspace",
  taskId: "preview-task",
  branch: "agent/ui-maintainer-spacing",
  state: "started",
  detail: null,
  createdAt: "2026-09-28T09:00:00.000Z",
  updatedAt: "2026-09-28T09:01:00.000Z",
} as unknown as AgentAssignment;

/** A second, failed assignment so the Activity tab shows "couldn't start". */
const PREVIEW_ASSIGNMENT_FAILED: AgentAssignment = {
  ...PREVIEW_ASSIGNMENT,
  id: "assignment-preview-2",
  requestId: "assign:preview-2",
  assignment: "Rework the empty state.",
  taskId: null,
  branch: null,
  detail: "The worktree could not be created.",
  state: "failed",
  createdAt: "2026-09-27T09:00:00.000Z",
  updatedAt: "2026-09-27T09:00:30.000Z",
} as unknown as AgentAssignment;

function installBridgeStubs() {
  const api = ((window as { api?: Record<string, unknown> }).api ??= {});
  const folders = (directoryPath: string) => {
    const prefix = `${directoryPath}/`;
    const entries = Object.keys(REPOSITORY_FILES)
      .filter((path) => path.startsWith(prefix) && !path.slice(prefix.length).includes("/"))
      .map((path) => ({ name: path.slice(prefix.length), path, type: "file" as const }));
    return entries.length ? { ok: true, entries } : { ok: false, entries: [], stderr: "missing" };
  };
  api.fs = {
    ...(api.fs as object | undefined),
    listDirectory: async (args: { directoryPath?: string }) => folders(args.directoryPath ?? ""),
    readFile: async (args: { filePath: string }) =>
      args.filePath in REPOSITORY_FILES
        ? { ok: true, content: REPOSITORY_FILES[args.filePath], revision: "1" }
        : { ok: false, content: "", revision: "", stderr: "missing" },
  };
  const scripts = params.get("scripts");
  api.scripts = {
    ...(api.scripts as object | undefined),
    getConfig: async () =>
      scripts === "error"
        ? { ok: false, error: "scripts.json could not be parsed", config: null }
        : { ok: true, config: { actions: scripts === "empty" ? [] : PREVIEW_SCRIPT_ACTIONS } },
  };
  api.persistence = {
    ...(api.persistence as object | undefined),
    listResultReviews: async () => ({ ok: true, hasMore: false, total: 1, results: [{
      repositoryPath: PREVIEW_ASSIGNMENT.repositoryPath, workspaceId: PREVIEW_ASSIGNMENT.workspaceId,
      taskId: PREVIEW_ASSIGNMENT.taskId, turnId: "spacing-result", id: "spacing-result",
      createdAt: "2026-09-28T09:11:00.000Z", taskTitle: "Settings sidebar", workspaceName: "Settings",
      repositoryName: "preview-repo", outcome: "completed", reviewedAt: "2026-09-28T09:13:00.000Z",
      markedReviewedAt: params.has("reviewed") ? "2026-09-28T09:14:00.000Z" : null,
      summary: "Keyboard navigation passed. The narrow layout still needs a visual check.",
    }] }),
  };
  api.agents = {
    recordTask: async () => ({ ok: true, value: PREVIEW_ASSIGNMENT }),
    releaseTask: async () => ({ ok: true, value: null }),
    listAssignments: async (args?: { agentConfigId?: string }) => ({
      ok: true,
      value:
        args?.agentConfigId === "ui-maintainer"
          ? [PREVIEW_ASSIGNMENT, PREVIEW_ASSIGNMENT_FAILED]
          : [],
    }),
    subscribeChanged: () => () => {},
  };
}

const PREVIEW_SCRIPT_ACTIONS = [
  { id: "lint", label: "Lint", description: "oxlint over src and electron" },
  { id: "test", label: "Unit tests", description: "bun test" },
  { id: "setup", label: "Setup", description: "Install dependencies" },
  { id: "preview", label: "Preview deploy", description: "Publish a preview build" },
];

const AVATAR_SIZES = ["xs", "sm", "md", "lg"] as const;

function AvatarSheet() {
  return (
    <div className={sx(styles.sheet)} data-testid="avatar-sheet">
      {AGENT_COLORS.map((color) => (
        <div key={color} className={sx(styles.sheetRow)}>
          <span className={sx(styles.sheetLabel)}>{color}</span>
          {AVATAR_SIZES.map((size) => (
            <AgentAvatar key={size} agent={{ id: color, name: `${color} agent`, appearance: { color } }} size={size} aria-label={null} />
          ))}
          <AgentAvatar agent={{ id: color, name: `${color} agent`, appearance: { color } }} size="md" providerId="claude-code" status="running" aria-label={null} />
          <AgentAvatar agent={{ id: color, name: `${color} agent`, appearance: { color } }} size="md" providerId="codex" status="needs-you" aria-label={null} />
        </div>
      ))}
      {[...BUILTIN_AGENTS, { id: "unknown-icon", name: "Unknown icon", appearance: { color: "blue" as const, icon: "not-in-catalog" } }].map((agent) => (
        <div key={agent.id} className={sx(styles.sheetRow)} data-testid={`avatar-icon-row-${agent.id}`}>
          <span className={sx(styles.sheetLabel)}>{agent.id}</span>
          {AVATAR_SIZES.map((size) => (
            <AgentAvatar key={size} agent={agent} size={size} aria-label={null} />
          ))}
          <AgentAvatar agent={agent} size="md" providerId="claude-code" status="running" aria-label={null} />
          <AgentAvatar agent={agent} size="xs" status="needs-you" aria-label={null} />
        </div>
      ))}
      <div className={sx(styles.sheetRow)}>
        <span className={sx(styles.sheetLabel)}>person</span>
        <span className={sx(styles.person)}>JK</span>
      </div>
    </div>
  );
}

export function AgentsPreview() {
  const theme = params.get("theme");
  const builtinTheme = BUILTIN_CUSTOM_THEMES.find((candidate) => candidate.id === theme) ?? null;
  const [seeded, setSeeded] = useState(false);
  useLayoutEffect(() => {
    applyThemeClass({ enabled: theme === "dark" || builtinTheme?.baseMode === "dark" });
    applyCustomTheme({ theme: builtinTheme });
  }, [theme, builtinTheme]);
  useLayoutEffect(() => {
    if (params.get("lang")) applyAppLocale(params.get("lang"));
    installBridgeStubs();
    applyUiDensity({ density: params.get("density") === "compact" ? "compact" : "regular" });
    useBridgeAttentionStore.setState({ snapshot: { ...EMPTY_BRIDGE_ATTENTION, items: [{
      id: "spacing-request", kind: "user-input", priority: 1, source: "live",
      repositoryPath: PREVIEW_ASSIGNMENT.repositoryPath, repositoryName: "preview-repo",
      workspaceId: "preview-workspace", workspaceName: "Settings",
      taskId: "preview-task", requestId: "spacing-choice", messageId: "spacing-message",
      createdAt: "2026-09-28T09:12:00.000Z", detail: "Apply the tighter spacing to compact mode too?",
    }] } });
    const custom = {
      ...duplicateAgent(getBuiltinAgent("implementer")!, []),
      id: "ui-maintainer",
      name: "UI maintainer",
      description: "Use for small UI fixes that must keep the design tokens and keyboard order.",
      appearance: { color: "violet" as const },
    };
    const attention = useBridgeAttentionStore.getState().snapshot;
    useBridgeAttentionStore.setState({ snapshot: { ...attention, blockingItems: attention.items } });
    useAgentAssignmentsStore.setState({ byTaskId: indexAssignmentsByTask([{ ...PREVIEW_ASSIGNMENT, agent: custom }]), loaded: true });
    useAppStore.getState().updateSettings({
      patch: {
        customAgents: [
          custom,
          {
            ...custom,
            id: "ship-ui",
            name: "Ship a UI fix",
            description: "Lands a small UI change and opens its PR.",
            workflow: [
              {
                id: "implement", title: "Implement", kind: "ai", instruction: "Make the change.", doneWhen: "It builds.", agentConfigId: "ui-maintainer",
                acceptanceCriteria: [
                  { text: "Workspace checks pass (lint, test)", required: true, verification: "stave-check", scriptIds: ["lint", "test"], mode: "all" },
                  { text: "Workspace checks pass (setup, retired)", required: true, verification: "stave-check", scriptIds: ["setup", "retired"] },
                ],
              },
              { id: "open-draft-pr", title: "Open draft PR", kind: "action", action: { type: "open-draft-pr" } },
            ],
          },
        ],
      },
    });
    useAppStore.setState({
      repositoryPath: "/tmp/preview-repo",
      activeWorkspaceId: "preview-workspace",
      workspacePathById: { "preview-workspace": "/tmp/preview-repo" },
    } as never);
    const edit = params.get("edit");
    if (edit === "1") useAgentsViewStore.getState().selectAgent("ui-maintainer");
    else if (edit) useAgentsViewStore.getState().selectAgent(edit);
    if (params.get("new") === "1") useAgentsUiStore.getState().requestNewAgent();
    setSeeded(true);
  }, []);
  const showDelete = params.get("delete") === "1";
  const custom = useAppStore((state) => state.settings.customAgents[0] ?? null);
  return (
    <main className={sx(styles.page)}>
      <div className={sx(styles.frame)}>
        {seeded && params.get("avatars") === "1" ? <AvatarSheet /> : null}
        {seeded && params.get("avatars") !== "1" ? (params.get("surface") === "1" ? <AgentsView /> : <AgentsTab />) : null}
        {seeded && showDelete && custom ? (
          <DeleteAgentDialog
            open
            onOpenChange={() => {}}
            agent={custom}
            references={{
              blocking: [{ kind: "workflow-stage", label: "Ship a UI fix", detail: "Implement", ownerId: "ship-ui" }],
              soft: [{ kind: "task", label: "Tighten the settings sidebar", ownerId: "preview-task" }],
            }}
            onDelete={() => {}}
            onArchive={() => {}}
          />
        ) : null}
      </div>
    </main>
  );
}

const styles = stylex.create({
  page: {
    height: "100vh",
    display: "flex",
    flexDirection: "column",
    backgroundColor: vars["--aui-color-canvas"],
    color: vars["--aui-color-text"],
  },
  frame: { flex: "1 1 auto", minHeight: 0, display: "flex", flexDirection: "column" },
  sheet: {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 auto",
    minHeight: 0,
    overflowY: "auto",
    gap: vars["--aui-space-12"],
    padding: vars["--aui-space-24"],
  },
  sheetRow: { display: "flex", alignItems: "center", gap: vars["--aui-space-16"] },
  sheetLabel: { width: 104, fontSize: vars["--aui-font-size-caption"], color: vars["--aui-color-text-muted"] },
  person: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: 28,
    height: 28,
    borderRadius: vars["--aui-radius-full"],
    backgroundColor: vars["--aui-color-surface-tint"],
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-caption"],
  },
});
