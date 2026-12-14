import { ListTaskReadStatesArgsSchema, SetTaskReadStatesArgsSchema, SetTaskReadStatesResponseSchema, TaskReadStatesResponseSchema } from "../../../src/lib/task-read-state";
import { TruncateTaskMessagesResultSchema } from "../../../src/lib/task-context/conversation-truncation";
import { UsageLimitReservationIdSchema } from "../../../src/lib/providers/usage-limit-reservation";
import { ipcMain } from "electron";
import { WorkspaceDirectionDraftScopeSchema, SaveWorkspaceDirectionDraftSchema } from "../../../src/lib/workspace-resume-brief";
import {
  RecordWorkspaceDocumentsArgsSchema,
  WorkspaceDocumentCatalogArgsSchema,
  WorkspaceDocumentRevisionArgsSchema,
  WorkspaceDocumentRevisionsArgsSchema,
  WorkspaceDocumentScopeSchema,
} from "../../../src/lib/documents/workspace-document-schemas";
import {
  ListResultReviewsArgsSchema,
  SetResultMarkedReviewedArgsSchema,
  SetResultReviewedArgsSchema,
  SetResultsReviewedArgsSchema,
} from "../../../src/lib/reviews/result-review";
import {
  ClearBridgeAttentionSnoozesArgsSchema,
  ListBridgeAttentionSnoozesArgsSchema,
  SnoozeBridgeAttentionArgsSchema,
} from "../../../src/lib/bridge/attention-snooze";
import {
  TurnSpendArgsSchema,
  type TurnSpendResponse,
} from "../../../src/lib/providers/turn-spend";
import {
  ClearNotificationHistoryArgsSchema,
  CreateNotificationArgsSchema,
  DeleteWorkspaceNotificationsArgsSchema,
  LoadWorkspaceEditorTabBodiesArgsSchema,
  ListActiveWorkspaceTurnsArgsSchema,
  LoadTaskMessagesArgsSchema,
  ListLatestWorkspaceTurnsArgsSchema,
  ListNotificationsArgsSchema,
  ListTaskTurnsArgsSchema,
  MarkAllNotificationsReadArgsSchema,
  MarkNotificationReadArgsSchema,
  PruneNotificationsArgsSchema,
  PersistenceFlushCompleteArgsSchema,
  PersistenceUpsertArgsSchema,
  SaveRepositoryRegistryArgsSchema,
  TruncateTaskMessagesAfterArgsSchema,
  WorkspaceIdArgsSchema,
} from "./schemas";
import {
  ensurePersistenceReady,
  getPersistenceBootstrapStatus,
} from "../state";
import { resolveRendererPersistenceFlush } from "../persistence-flush-gate";

export function registerPersistenceHandlers() {
  ipcMain.handle("persistence:has-usage-limit-resume", async (_event, id: unknown) => {
    const parsed = UsageLimitReservationIdSchema.parse(id);
    return (await ensurePersistenceReady()).turnAdmission.hasUsageLimitResume(parsed);
  });
  ipcMain.handle("persistence:record-workspace-documents", async (_event, args: unknown) => {
    const parsed = RecordWorkspaceDocumentsArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, changes: [] };
    const store = await ensurePersistenceReady();
    return { ok: true, changes: store.documents.record(parsed.data) };
  });
  ipcMain.handle("persistence:workspace-document-activity", async (_event, args: unknown) => {
    const parsed = WorkspaceDocumentScopeSchema.safeParse(args);
    if (!parsed.success) return { ok: false, documents: [], turnLinks: [] };
    const store = await ensurePersistenceReady();
    return { ok: true, ...store.documents.activity(parsed.data.workspaceId) };
  });
  ipcMain.handle("persistence:workspace-document-catalog", async (_event, args: unknown) => {
    const parsed = WorkspaceDocumentCatalogArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, entries: [] };
    const store = await ensurePersistenceReady();
    return { ok: true, entries: store.documents.catalog(parsed.data.excludeWorkspaceId) };
  });
  ipcMain.handle("persistence:workspace-document-revisions", async (_event, args: unknown) => {
    const parsed = WorkspaceDocumentRevisionsArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, revisions: [] };
    const store = await ensurePersistenceReady();
    return { ok: true, revisions: store.documents.revisions(parsed.data.workspaceId, parsed.data.filePath) };
  });
  ipcMain.handle("persistence:workspace-document-revision", async (_event, args: unknown) => {
    const parsed = WorkspaceDocumentRevisionArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, content: null };
    const store = await ensurePersistenceReady();
    const content = store.documents.content(parsed.data.workspaceId, parsed.data.filePath, parsed.data.revision);
    return { ok: content !== null, content };
  });
  ipcMain.handle("persistence:load-direction-draft", async (_event, args: unknown) => {
    const parsed = WorkspaceDirectionDraftScopeSchema.safeParse(args);
    if (!parsed.success) return { ok: false, draft: null };
    const store = await ensurePersistenceReady();
    return { ok: true, draft: store.directionDrafts.load(parsed.data.workspaceId) };
  });
  ipcMain.handle("persistence:save-direction-draft", async (_event, args: unknown) => {
    const parsed = SaveWorkspaceDirectionDraftSchema.safeParse(args);
    if (!parsed.success) return { ok: false };
    const store = await ensurePersistenceReady();
    store.directionDrafts.save(parsed.data.workspaceId, parsed.data.draft);
    return { ok: true };
  });
  ipcMain.handle("persistence:list-task-read-states", async (_event, input: unknown) => {
    const args = ListTaskReadStatesArgsSchema.parse(input);
    const store = await ensurePersistenceReady();
    return TaskReadStatesResponseSchema.parse({ok:true,states:store.resultReviews.listTaskReadStates(args)});
  });
  ipcMain.handle("persistence:set-task-read-states", async (_event, input: unknown) => {
    const args = SetTaskReadStatesArgsSchema.parse(input);
    const store = await ensurePersistenceReady();
    return SetTaskReadStatesResponseSchema.parse({ok:true,...store.resultReviews.setTaskReadStates(args)});
  });
  ipcMain.handle("persistence:list-result-reviews", async (_event, args: unknown) => {
    const parsed = ListResultReviewsArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, results: [], total: 0, hasMore: false };
    const store = await ensurePersistenceReady();
    return { ok: true, ...store.resultReviews.list(parsed.data) };
  });
  ipcMain.handle("persistence:set-result-reviewed", async (_event, args: unknown) => {
    const parsed = SetResultReviewedArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, result: null };
    const store = await ensurePersistenceReady();
    const result = store.resultReviews.setReviewed(parsed.data);
    return { ok: result !== null, result };
  });
  ipcMain.handle("persistence:set-result-marked-reviewed", async (_event, args: unknown) => {
    const parsed = SetResultMarkedReviewedArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, result: null };
    const store = await ensurePersistenceReady();
    const result = store.resultReviews.setMarkedReviewed(parsed.data);
    return { ok: result !== null, result };
  });
  ipcMain.handle("persistence:set-results-reviewed", async (_event, args: unknown) => {
    const parsed = SetResultsReviewedArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, updated: 0 };
    const store = await ensurePersistenceReady();
    return { ok: true, updated: store.resultReviews.setManyReviewed(parsed.data) };
  });
  ipcMain.handle("persistence:list-bridge-attention-snoozes", async (_event, args: unknown) => {
    const parsed = ListBridgeAttentionSnoozesArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, snoozes: [] };
    const store = await ensurePersistenceReady();
    return { ok: true, snoozes: store.bridgeAttentionSnoozes.list(parsed.data) };
  });
  ipcMain.handle("persistence:snooze-bridge-attention", async (_event, args: unknown) => {
    const parsed = SnoozeBridgeAttentionArgsSchema.safeParse(args);
    if (!parsed.success) return { ok: false, snooze: null };
    const store = await ensurePersistenceReady();
    return { ok: true, snooze: store.bridgeAttentionSnoozes.snooze(parsed.data) };
  });
  ipcMain.handle("persistence:clear-bridge-attention-snoozes", async (_event, args: unknown) => {
    const parsed = ClearBridgeAttentionSnoozesArgsSchema.safeParse(args ?? {});
    if (!parsed.success) return { ok: false, cleared: 0 };
    const store = await ensurePersistenceReady();
    return { ok: true, cleared: store.bridgeAttentionSnoozes.clear(parsed.data) };
  });
  ipcMain.handle("persistence:get-bootstrap-status", async () => {
    return getPersistenceBootstrapStatus();
  });

  ipcMain.handle("persistence:list-workspaces", async () => {
    const store = await ensurePersistenceReady();
    const rows = store.listWorkspaceSummaries();
    return { ok: true, rows };
  });

  ipcMain.handle(
    "persistence:load-workspace",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, snapshot: null };
      }
      const store = await ensurePersistenceReady();
      const snapshot = store.loadWorkspaceSnapshot({
        workspaceId: parsedArgs.data.workspaceId,
      });
      return { ok: true, snapshot };
    },
  );

  ipcMain.handle(
    "persistence:load-workspace-shell",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, shell: null };
      }
      const store = await ensurePersistenceReady();
      const shell = store.loadWorkspaceShell({
        workspaceId: parsedArgs.data.workspaceId,
      });
      return { ok: true, shell };
    },
  );

  ipcMain.handle(
    "persistence:load-workspace-shell-for-restore",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, shell: null };
      }
      const store = await ensurePersistenceReady();
      const shell = store.loadWorkspaceShellForRestore({
        workspaceId: parsedArgs.data.workspaceId,
      });
      return { ok: true, shell };
    },
  );

  ipcMain.handle(
    "persistence:load-workspace-shell-lite",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, shellLite: null };
      }
      const store = await ensurePersistenceReady();
      const shellLite = store.loadWorkspaceShellLite({
        workspaceId: parsedArgs.data.workspaceId,
      });
      return { ok: true, shellLite };
    },
  );

  ipcMain.handle(
    "persistence:load-workspace-shell-summary",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, summary: null };
      }
      const store = await ensurePersistenceReady();
      const summary = store.loadWorkspaceShellSummary({
        workspaceId: parsedArgs.data.workspaceId,
      });
      return { ok: true, summary };
    },
  );

  ipcMain.handle(
    "persistence:load-task-messages",
    async (_event, args: unknown) => {
      const parsedArgs = LoadTaskMessagesArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, page: null };
      }
      const store = await ensurePersistenceReady();
      const page = store.loadTaskMessagesPage(parsedArgs.data);
      return { ok: true, page };
    },
  );

  ipcMain.handle(
    "persistence:truncate-task-messages-after",
    async (_event, args: unknown) => {
      const parsedArgs = TruncateTaskMessagesAfterArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, removedCount: 0 };
      }
      const store = await ensurePersistenceReady();
      return TruncateTaskMessagesResultSchema.parse(store.truncateTaskMessagesAfter(parsedArgs.data));
    },
  );

  ipcMain.handle(
    "persistence:load-workspace-editor-tab-bodies",
    async (_event, args: unknown) => {
      const parsedArgs = LoadWorkspaceEditorTabBodiesArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, bodies: [] };
      }
      const store = await ensurePersistenceReady();
      const bodies = store.loadWorkspaceEditorTabBodies(parsedArgs.data);
      return { ok: true, bodies };
    },
  );

  ipcMain.handle("persistence:load-repository-registry", async () => {
    const store = await ensurePersistenceReady();
    const repositories = store.loadRepositoryRegistry();
    return { ok: true, repositories, activeRepositoryPath: store.loadActiveRepositoryPath() };
  });

  ipcMain.handle(
    "persistence:upsert-workspace",
    async (_event, args: unknown) => {
      const parsedArgs = PersistenceUpsertArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false };
      }
      const store = await ensurePersistenceReady();
      store.upsertWorkspace({
        id: parsedArgs.data.id,
        name: parsedArgs.data.name,
        snapshot: parsedArgs.data.snapshot,
        creationOptions: parsedArgs.data.creationOptions,
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "persistence:save-repository-registry",
    async (_event, args: unknown) => {
      const parsedArgs = SaveRepositoryRegistryArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false };
      }
      const store = await ensurePersistenceReady();
      // The renderer's copy may predate a workspace the host service created.
      store.saveRepositoryRegistry({
        repositories: parsedArgs.data.repositories as never[],
        activeRepositoryPath: parsedArgs.data.activeRepositoryPath,
        keepUnseenWorkspaces: true,
      });
      return { ok: true };
    },
  );

  // Renderer acknowledgement for the quit-time flush gate. Replaces the old
  // blocking `persistence:upsert-workspace-sync`: the renderer now performs an
  // ordinary async `upsertWorkspace` and reports completion here, so the main
  // thread never runs a full snapshot write inside a synchronous IPC reply.
  ipcMain.handle("persistence:flush-complete", (_event, args: unknown) => {
    const parsedArgs = PersistenceFlushCompleteArgsSchema.safeParse(args);
    if (!parsedArgs.success) return { ok: false };
    return resolveRendererPersistenceFlush(parsedArgs.data);
  });

  ipcMain.handle(
    "persistence:close-workspace",
    async (_event, args: unknown) => {
      const parsedArgs = WorkspaceIdArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false };
      }
      const store = await ensurePersistenceReady();
      return store.closeWorkspace({ workspaceId: parsedArgs.data.workspaceId });
    },
  );

  ipcMain.handle(
    "persistence:list-notifications",
    async (_event, args: unknown) => {
      const parsedArgs = ListNotificationsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, notifications: [] };
      }
      const store = await ensurePersistenceReady();
      const notifications = store.listNotifications(parsedArgs.data);
      return { ok: true, notifications };
    },
  );

  ipcMain.handle(
    "persistence:create-notification",
    async (_event, args: unknown) => {
      const parsedArgs = CreateNotificationArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, inserted: false, notification: null };
      }
      const store = await ensurePersistenceReady();
      const result = store.createNotification({
        notification: {
          ...parsedArgs.data.notification,
          action: parsedArgs.data.notification.action ?? null,
          taskId: parsedArgs.data.notification.taskId ?? null,
          taskTitle: parsedArgs.data.notification.taskTitle ?? null,
          turnId: parsedArgs.data.notification.turnId ?? null,
          workspaceId: parsedArgs.data.notification.workspaceId ?? null,
          workspaceName: parsedArgs.data.notification.workspaceName ?? null,
          repositoryPath: parsedArgs.data.notification.repositoryPath ?? null,
          repositoryName: parsedArgs.data.notification.repositoryName ?? null,
          providerId: parsedArgs.data.notification.providerId ?? null,
          payload: parsedArgs.data.notification.payload ?? {},
        },
      });
      return {
        ok: true,
        inserted: result.inserted,
        notification: result.notification,
      };
    },
  );

  ipcMain.handle(
    "persistence:mark-notification-read",
    async (_event, args: unknown) => {
      const parsedArgs = MarkNotificationReadArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, notification: null };
      }
      const store = await ensurePersistenceReady();
      const notification = store.markNotificationRead(parsedArgs.data);
      return { ok: true, notification };
    },
  );

  ipcMain.handle(
    "persistence:mark-all-notifications-read",
    async (_event, args: unknown) => {
      const parsedArgs = MarkAllNotificationsReadArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, count: 0 };
      }
      const store = await ensurePersistenceReady();
      const count = store.markAllNotificationsRead(parsedArgs.data);
      return { ok: true, count };
    },
  );

  ipcMain.handle(
    "persistence:prune-notifications",
    async (_event, args: unknown) => {
      const parsedArgs = PruneNotificationsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, count: 0 };
      }
      const store = await ensurePersistenceReady();
      const count = store.pruneNotifications(parsedArgs.data);
      return { ok: true, count };
    },
  );

  ipcMain.handle(
    "persistence:delete-notifications-for-workspaces",
    async (_event, args: unknown) => {
      const parsedArgs = DeleteWorkspaceNotificationsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, count: 0 };
      }
      const store = await ensurePersistenceReady();
      const count = store.deleteNotificationsForWorkspaces(parsedArgs.data);
      return { ok: true, count };
    },
  );

  ipcMain.handle("persistence:delete-orphaned-notifications", async () => {
    // No arguments on purpose: the store decides which workspaces are gone.
    const store = await ensurePersistenceReady();
    const { count, workspaceIds } = store.deleteOrphanedNotifications();
    return { ok: true, count, workspaceIds };
  });

  ipcMain.handle(
    "persistence:clear-notification-history",
    async (_event, args: unknown) => {
      const parsedArgs = ClearNotificationHistoryArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, count: 0 };
      }
      const store = await ensurePersistenceReady();
      const count = store.clearNotificationHistory();
      return { ok: true, count };
    },
  );

  ipcMain.handle(
    "persistence:list-task-turns",
    async (_event, args: unknown) => {
      const parsedArgs = ListTaskTurnsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, turns: [] };
      }
      const store = await ensurePersistenceReady();
      const turns = store.listTurns({
        workspaceId: parsedArgs.data.workspaceId,
        taskId: parsedArgs.data.taskId,
        limit: parsedArgs.data.limit,
      });
      return { ok: true, turns };
    },
  );

  // The status bar's tokens item and its popover's cost: usage reported on
  // turn rows, per provider, since the local day and month starts the
  // renderer chose.
  ipcMain.handle(
    "persistence:summarize-turn-spend",
    async (_event, args: unknown): Promise<TurnSpendResponse> => {
      const parsedArgs = TurnSpendArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, spend: [] };
      }
      const store = await ensurePersistenceReady();
      return { ok: true, spend: store.turnSpend.summarize(parsedArgs.data) };
    },
  );

  ipcMain.handle(
    "persistence:list-latest-workspace-turns",
    async (_event, args: unknown) => {
      const parsedArgs = ListLatestWorkspaceTurnsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, turns: [] };
      }
      const store = await ensurePersistenceReady();
      const turns = store.listLatestTurnsForWorkspace({
        workspaceId: parsedArgs.data.workspaceId,
        limit: parsedArgs.data.limit,
      });
      return { ok: true, turns };
    },
  );

  ipcMain.handle(
    "persistence:list-active-workspace-turns",
    async (_event, args: unknown) => {
      const parsedArgs = ListActiveWorkspaceTurnsArgsSchema.safeParse(args);
      if (!parsedArgs.success) {
        return { ok: false, turns: [] };
      }
      const store = await ensurePersistenceReady();
      const turns = store.listActiveTurnsForWorkspace({
        workspaceId: parsedArgs.data.workspaceId,
        limit: parsedArgs.data.limit,
      });
      return { ok: true, turns };
    },
  );
}
