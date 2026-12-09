import { ARCHIVED_SEARCH_VIEW_MARKER, useArchivedSearchView } from "@/store/archived-search-view";
import { Alert } from "@/components/aui/components/Alert";
import { formatDate } from "@/i18n/format";
import { setWorkspaceSidebarCollapsed } from "@/store/workspace-sidebar-fold-store";
import { i18n, useTranslation } from "@/i18n";
import {
  Bug,
  FolderOpen,
  Layers,
  ListChecks,
  SearchCode,
  type LucideIcon,
} from "lucide-react";
import { chatAreaStyles } from "./chat-area.styles";
import { sx } from "../aui/utils/stylex";
import { memo, useCallback, useEffect, useRef, type MouseEvent } from "react";
import { ChatInput } from "@/components/session/ChatInput";
import { TaskStartGuide } from "@/components/session/TaskStartGuide";
import { ChatPanel } from "@/components/session/ChatPanel";
import {
  insertTaskStarterPrompt,
  resolveChatAreaViewMode,
  resolveHydratingRepositoryCopy,
} from "@/components/session/chat-area.utils";
import { selectTaskPromptDraft } from "@/store/prompt-draft-state";
import { EmptySplash } from "@/components/session/EmptySplash";
import { TurnActivity } from "@/components/session/TurnActivity";
import { SideChatPanel } from "@/components/session/side-chat/SideChatPanel";
import { SessionLoadingState } from "@/components/session/SessionLoadingState";
import {
  Button,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui";
import { isTaskArchived, isTaskManaged } from "@/lib/tasks";
import { RenderProfiler } from "@/lib/render-profiler";
import { transcriptWidthStyles, useTranscriptWidthTheme } from "@/components/ai-elements/transcript-width";
import { TaskScopeProvider } from "@/components/session/task-scope-context";
import { useAppStore } from "@/store/app.store";
import {
  selectHasPendingSend,
  usePendingAutoRoutingStore,
} from "@/store/pending-auto-routing-store";
import { useShallow } from "zustand/react/shallow";

const EMPTY_MESSAGES: readonly unknown[] = [];

/**
 * The empty task's starters: one set, in the app's language. Picking one puts
 * its prompt in the composer (after any draft already written there).
 */
const TASK_START_OPTIONS = [
  {
    get label() { return i18n.t("session:chatArea.label"); },
    get prompt() { return i18n.t("session:chatArea.starterPromptFeature"); },
    icon: ListChecks,
  },
  {
    get label() { return i18n.t("session:chatArea.label2"); },
    get prompt() { return i18n.t("session:chatArea.starterPromptFix"); },
    icon: Bug,
  },
  {
    get label() { return i18n.t("session:chatArea.label3"); },
    get prompt() { return i18n.t("session:chatArea.starterPromptReview"); },
    icon: SearchCode,
  },
] as const satisfies readonly {
  label: string;
  prompt: string;
  icon: LucideIcon;
}[];

function TaskStartPanel(props: { onSelect: (prompt: string) => void }) {
  useTranslation();
  return (
    <section
      data-testid="empty-splash"
      className={sx(chatAreaStyles.startPanel)}
    >
      <div className={sx(chatAreaStyles.startStack)}>
        <TaskStartGuide />
        <div
          className={sx(chatAreaStyles.startOptions)}
          aria-label={i18n.t("session:chatArea.ariaLabel")}
        >
          {TASK_START_OPTIONS.map((option) => {
            const Icon = option.icon;
            return (
              <Button
                key={option.label}
                type="button"
                variant="secondary"
                xstyle={chatAreaStyles.startOption}
                onClick={() => props.onSelect(option.prompt)}
              >
                <Icon className={sx(chatAreaStyles.startOptionIcon)} />
                {option.label}
              </Button>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export interface ChatAreaProps {
  /**
   * Explicit task to render. Defaults to the store's active task id; the
   * pane host passes the panel's own task id so split panels stay scoped.
   */
  taskId?: string;
  /** Changes whenever a hidden pane is attached again. */
  scrollActivationKey?: string | number;
}

export const ChatArea = memo(function ChatArea(props: ChatAreaProps) {
  useTranslation();
  return (
    // Scope every session descendant (message list, prompt input, plan
    // viewer, ...) to this panel's task so unfocused split panels never
    // render or mutate the globally active task's state.
    <TaskScopeProvider taskId={props.taskId ?? null}>
      <ChatAreaImpl {...props} />
    </TaskScopeProvider>
  );
});

/**
 * The composer dock. Two view modes mount it — an empty task above the start
 * panel, a live task below the transcript — and they must mount it the same
 * way: `z-30` keeps the composer's popovers above the message pane, and the
 * shared `RenderProfiler` id keeps both paths on one profile rather than two
 * halves of the same measurement.
 */
function ChatAreaComposerDock({archivedTaskId, archivedAt}: {archivedTaskId?: string; archivedAt?: string | null}) {
  useTranslation();
  const restoreBusy = useArchivedSearchView((state) => state.busy);
  const restoreFailed = useArchivedSearchView((state) => state.failed);
  const workspaceArchivedAt = useArchivedSearchView((state) => state.archivedAt);
  if(archivedTaskId) {
    // The task's own archive time, else its archived workspace's; the read-only marker is neither.
    const at = archivedAt && archivedAt !== ARCHIVED_SEARCH_VIEW_MARKER ? archivedAt : workspaceArchivedAt;
    const date = at ? formatDate(at, { month: "short", day: "numeric", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }) : "";
    return <div className={sx(chatAreaStyles.dock)}>
      <Alert title={date ? i18n.t("session:chatArea.archivedOn", { date }) : i18n.t("session:chatArea.archivedUndated")} role="status" data-testid="archived-task-banner"
        action={<Button size="sm" variant="secondary" disabled={restoreBusy} onClick={()=>useAppStore.getState().restoreTask({taskId:archivedTaskId})}>{i18n.t("session:chatArea.restore")}</Button>}>{restoreFailed ? i18n.t("workspace:cleanupCenter.unavailable") : null}</Alert>
    </div>;
  }
  return (
    <div className={sx(chatAreaStyles.dock)}>
      <RenderProfiler id="ChatInput" thresholdMs={8}>
        <ChatInput />
      </RenderProfiler>
    </div>
  );
}

function ChatAreaImpl(props: ChatAreaProps) {
  useTranslation();
  const explicitTaskId = props.taskId;
  const sessionAreaRef = useRef<HTMLDivElement>(null);
  const [
    repositoryPath,
    hasHydratedWorkspaces,
    hasAnyWorkspace,
    hasSelectedWorkspace,
    hasSelectedTask,
    activeTaskId,
    activeTaskMessageCount,
    loadedTaskMessageCount,
    activeTask,
    activeTurnId,
    isScopedTaskGloballyActive,
    persistenceBootstrapPhase,
    persistenceBootstrapMessage,
    refreshActiveManagedTask,
    createRepository,
    createTask,
    updatePromptDraft,
    loadTaskMessages,
  ] = useAppStore(
    useShallow((state) => {
      const scopedTaskId = explicitTaskId ?? state.activeTaskId;
      return [
        state.repositoryPath,
        state.hasHydratedWorkspaces,
        state.workspaces.length > 0,
        state.workspaces.some(
          (workspace) => workspace.id === state.activeWorkspaceId,
        ),
        state.tasks.some(
          (task) => task.id === scopedTaskId,
        ),
        scopedTaskId,
        Math.max(
          state.messageCountByTask[scopedTaskId] ?? 0,
          (state.messagesByTask[scopedTaskId] ?? EMPTY_MESSAGES).length,
        ),
        (state.messagesByTask[scopedTaskId] ?? EMPTY_MESSAGES).length,
        state.tasks.find(
          (task) => task.id === scopedTaskId,
        ) ?? null,
        state.activeTurnIdsByTask[scopedTaskId],
        state.activeTaskId === scopedTaskId,
        state.persistenceBootstrapPhase,
        state.persistenceBootstrapMessage,
        state.refreshActiveManagedTask,
        state.createRepository,
        state.createTask,
        state.updatePromptDraft,
        state.loadTaskMessages,
      ] as const;
    }),
  );
  const hasFailedSends = useAppStore(
    (state) => (state.failedSendsByTask[activeTaskId]?.length ?? 0) > 0,
  );
  // Waiting on Auto's classifier, or an Agent-mode prompt on its run.
  const hasPendingSend = usePendingAutoRoutingStore((state) =>
    selectHasPendingSend(state, activeTaskId),
  );
  const archivedView = useArchivedSearchView((state) => state.view);
  const viewingArchive = archivedView?.workspaceId === useAppStore((state) => state.activeWorkspaceId);
  const viewMode = resolveChatAreaViewMode({
    repositoryPath,
    hasHydratedWorkspaces,
    hasAnyWorkspace,
    hasSelectedWorkspace: hasSelectedWorkspace || viewingArchive,
    hasSelectedTask,
    activeTaskMessageCount,
    hasUnsentPrompt: hasFailedSends || hasPendingSend,
  });
  const hydratingRepositoryCopy = resolveHydratingRepositoryCopy({
    persistenceBootstrapPhase,
    persistenceBootstrapMessage,
  });
  // refreshActiveManagedTask always refreshes the store's GLOBAL active
  // task (it takes no task id), so only the panel whose task is globally
  // active may poll — unfocused split panels would otherwise trigger
  // redundant refreshes of a different task every 3s.
  const shouldPollManagedTask =
    isScopedTaskGloballyActive &&
    isTaskManaged(activeTask) &&
    Boolean(activeTurnId);

  // Restored and split panes can mount without a task-selection event. Load
  // their own persisted window rather than waiting for another focus change.
  useEffect(() => {
    if (
      hasSelectedTask &&
      loadedTaskMessageCount === 0 &&
      activeTaskMessageCount > 0
    ) {
      void loadTaskMessages({ taskId: activeTaskId });
    }
  }, [
    activeTaskId,
    activeTaskMessageCount,
    hasSelectedTask,
    loadedTaskMessageCount,
    loadTaskMessages,
    props.scrollActivationKey,
  ]);

  const handleTaskStartOption = useCallback(
    (prompt: string) => {
      // The composer saves its text when it loses focus to this button, so
      // the stored draft is what the user sees.
      const draft = selectTaskPromptDraft(useAppStore.getState(), activeTaskId)?.text ?? "";
      updatePromptDraft({
        taskId: activeTaskId,
        patch: { text: insertTaskStarterPrompt(draft, prompt) },
      });
      window.requestAnimationFrame(() => {
        sessionAreaRef.current
          ?.querySelector<HTMLElement>('[data-prompt-lexical-editor="true"]')
          ?.focus();
      });
    },
    [activeTaskId, updatePromptDraft],
  );

  useEffect(() => {
    if (!shouldPollManagedTask) {
      return;
    }
    void refreshActiveManagedTask();
    const handle = window.setInterval(() => {
      void refreshActiveManagedTask();
    }, 3000);
    return () => window.clearInterval(handle);
  }, [refreshActiveManagedTask, shouldPollManagedTask]);

  const handleSessionAreaMouseDownCapture = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) {
        return;
      }

      // Portaled popup content still bubbles through this React tree. Keep the
      // session focus handler from stealing focus before the click lands.
      if (
        target.closest(
          "button, summary, a, input, textarea, select, [role='button'], [role='link'], [role='textbox'], [role='option'], [contenteditable='true'], [data-ui-popup-positioner], [data-task-abort-exempt]",
        )
      ) {
        return;
      }

      sessionAreaRef.current?.focus({ preventScroll: true });
    },
    [],
  );

  // The transcript and the composer take the same width step: the session area is the surface they measure.
  const widthTheme = useTranscriptWidthTheme();
  const sessionAreaProps = {
    ref: sessionAreaRef,
    tabIndex: -1,
    "data-testid": "session-area",
    "data-task-abort-scope": "",
    // Cmd/Ctrl+F from anywhere in this area (the composer included) finds in its transcript.
    "data-conversation-find-scope": "",
    onMouseDownCapture: handleSessionAreaMouseDownCapture,
    className: sx(chatAreaStyles.sessionArea, transcriptWidthStyles.surface),
  } as const;

  if (viewMode === "no_project") {
    return (
      <div {...sessionAreaProps}>
        <Empty data-testid="splash-no-project">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <FolderOpen strokeWidth={1.25} />
            </EmptyMedia>
            <EmptyTitle>{i18n.t("session:chatArea.chatAreaImpl")}</EmptyTitle>
            <EmptyDescription>
              {i18n.t("session:chatArea.chatAreaImpl2")}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => void createRepository({})}>
              <FolderOpen className={sx(chatAreaStyles.buttonIcon)} />
              {i18n.t("session:chatArea.chatAreaImpl3")}</Button>
          </EmptyContent>
        </Empty>
      </div>
    );
  }

  if (viewMode === "hydrating_project") {
    return (
      <div {...sessionAreaProps}>
        <SessionLoadingState
          testId="session-loading-state"
          title={hydratingRepositoryCopy.title}
          description={hydratingRepositoryCopy.description}
        />
      </div>
    );
  }

  if (viewMode === "no_workspace") {
    return (
      <div {...sessionAreaProps}>
        <Empty data-testid="splash-no-workspace">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <Layers strokeWidth={1.25} />
            </EmptyMedia>
            <EmptyTitle>{i18n.t("session:chatArea.chatAreaImpl4")}</EmptyTitle>
            <EmptyDescription>
              {i18n.t("session:chatArea.chatAreaImpl5")}</EmptyDescription>
          </EmptyHeader>
          <Button onClick={() => setWorkspaceSidebarCollapsed(false)}>{i18n.t("common:transcriptFind.showSidebar")}</Button>
        </Empty>
      </div>
    );
  }

  if (viewMode === "no_task") {
    return (
      <div {...sessionAreaProps}>
        <div className={sx(chatAreaStyles.scrollColumn)}>
          <div className={sx(chatAreaStyles.centeredColumn)}>
            <EmptySplash
              layout="top-card"
              onCreateTask={() => createTask({ title: "" })}
              showCreateTaskAction
              showCreateCliSessionAction
            />
          </div>
        </div>
      </div>
    );
  }

  if (viewMode === "empty_task") {
    return (
      <div {...sessionAreaProps}>
        <div className={sx(chatAreaStyles.surface, widthTheme)}>
          <div
            className={sx(
              chatAreaStyles.scrollColumn,
              chatAreaStyles.emptyBody,
            )}
          >
            <TaskStartPanel onSelect={handleTaskStartOption} />
          </div>
          <ChatAreaComposerDock archivedTaskId={activeTask && isTaskArchived(activeTask) ? activeTaskId : undefined} archivedAt={activeTask?.archivedAt} />
        </div>
      </div>
    );
  }

  return (
    <div {...sessionAreaProps}>
      <div className={sx(chatAreaStyles.surface, widthTheme)}>
        <div className={sx(chatAreaStyles.surface)}>
          {/* The message pane must be a flex column so `ChatPanel`'s
              `Conversation` root (`flex min-h-0 flex-1`) can claim the
              remaining height and keep its internal list scrollable. */}
          <RenderProfiler id="ChatPanel" thresholdMs={8}>
            <ChatPanel scrollActivationKey={props.scrollActivationKey} />
          </RenderProfiler>
          <div className={sx(chatAreaStyles.overlay)}>
            {/* The floating card of the turn's details. Renders only when
                `settings.turnActivityPlacement === "floating"` and the
                composer shelf's toggle has it open; the run line itself stays
                on the shelf. */}
            <RenderProfiler id="TurnActivityFloating">
              <TurnActivity host="floating" />
            </RenderProfiler>
            {/* A side question about the task. What changed while you were
                away is in the conversation itself, where you had left off. */}
            <SideChatPanel taskId={activeTaskId} host="conversation" />
          </div>
          {/* Outside the pointer-events-none overlay, and outside both of its
              triggers: the exchange card clears on a linger timer and the
              activity shelf is keyed per turn, so a dialog owned by either
              would disappear while it was being read. */}
        </div>
        <ChatAreaComposerDock archivedTaskId={activeTask && isTaskArchived(activeTask) ? activeTaskId : undefined} archivedAt={activeTask?.archivedAt} />
      </div>
    </div>
  );
}
