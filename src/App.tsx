import { watchResume } from "@/store/resume-refresh";
import { RestartContinuationNotice } from "@/components/layout/RestartContinuationNotice";
import { useRestartContinuation } from "@/store/use-restart-continuation";
import { useDelegationPermissionSync } from "@/lib/runs/useDelegationPermissionSync";
import { useAgentRunSync } from "@/store/agent-runs-store";
import { useWakeUpSync } from "@/store/wake-ups-store";
import { useUsageLimitAutoResume } from "@/store/use-usage-limit-auto-resume";
import { useBridgeAgentRunSync } from "@/store/bridge-agent-runs-store";
import { useTarsChangeSubscription } from "@/store/tars-snapshot-store";
import { useAgentSync } from "@/lib/agents/useAgentSync";
import { useEffect } from "react";
import { AppShell } from "@/components/layout/AppShell";
import { WorkspaceSaveNotice } from "@/components/layout/WorkspaceSaveNotice";
import { flushPendingSnapshotPersists } from "@/store/workspace-session-state";
import { LensCdpApprovalDialog } from "@/components/layout/LensCdpApprovalDialog";
import { CraneDispatchApprovalDialog } from "@/components/layout/CraneDispatchApprovalDialog";
import { InlineRenderPreviewContextSync } from "@/components/session/message/inline-render-preview-sync";
import { useLensGuestHost } from "@/components/panes/useLensGuestHost";
import { useLensSessionClosedEvents } from "@/components/panes/useLensSessionClosedEvents";
import { useLensSessionPresentationRequests } from "@/components/panes/useLensSessionPresentationRequests";
import { TooltipProvider } from "@/components/ui";
import type { LensSecurityConfig } from "@/lib/lens/lens.types";
import { useAppStore } from "@/store/app.store";
import { flushComposers } from "@/store/composer-flush";
import { flushTarsDraftForQuit } from "@/store/tars-draft-store";
import {
  flushAppStorePersistence,
  flushPersistenceForQuit,
} from "@/store/app-store-persistence";
import {
  applyCraneDispatchJobUpdate,
  enqueueCraneDispatchApproval,
  setCraneConnectorClientStatus,
} from "@/lib/crane-connector/client-state";
import { normalizeCraneConnectorSettings } from "@/lib/crane-connector/types";
import { bootstrapTrackerIssuesClient } from "@/lib/tracker-issues/bootstrap";
import { mergeLocalMcpTaskTurnUpdates } from "@/lib/local-mcp/task-turn-update";
import { syncHostWorkspaceChange } from "@/store/host-workspace-sync";
import { refreshRegisteredWorkspaceDocumentActivity } from "@/store/workspace-documents-store";
import { primeProviderModelCatalogs } from "@/lib/providers/use-provider-model-catalogs";

function buildLensSecurityConfig(): LensSecurityConfig {
  const settings = useAppStore.getState().settings;
  return {
    allowedHosts: settings.lensAllowedHosts,
    blockedHosts: settings.lensBlockedHosts,
    developerModeCdp: settings.lensDeveloperModeCdp,
    cdpLocalHostExemption: settings.lensCdpLocalHostExemption,
    cdpApprovedHosts: settings.lensCdpApprovedHosts,
    siteToolsEnabled: settings.lensSiteToolsEnabled,
  };
}

function pushLensSecurityConfig(): void {
  void window.api?.lens?.setSecurityConfig?.(buildLensSecurityConfig());
}

export default function App() {
  useRestartContinuation();
  // Above the pane tree on purpose: Lens pages outlive the panels that show
  // them, and agent-opened sessions have no panel at all.
  useLensGuestHost();
  useLensSessionPresentationRequests();
  useLensSessionClosedEvents();
  useAgentRunSync();
  useWakeUpSync();
  useUsageLimitAutoResume();
  useBridgeAgentRunSync();
  // One app-wide reader: Bridge, the tray and owner labels follow Tars pushes.
  useTarsChangeSubscription();
  useAgentSync();
  useDelegationPermissionSync();

  useEffect(() => {
    const subscribeTaskTurnUpdates =
      window.api?.localMcp?.subscribeTaskTurnUpdates;
    if (!subscribeTaskTurnUpdates) {
      return;
    }

    const pendingByTaskTurn = new Map<
      string,
      Parameters<ReturnType<typeof useAppStore.getState>["syncHostTaskTurn"]>[0]
    >();
    const timerByTaskTurn = new Map<string, number>();
    const runningTaskTurns = new Set<string>();
    let disposed = false;

    const flush = async (key: string) => {
      if (disposed || runningTaskTurns.has(key)) {
        return;
      }
      const update = pendingByTaskTurn.get(key);
      if (!update) {
        return;
      }
      pendingByTaskTurn.delete(key);
      runningTaskTurns.add(key);
      try {
        await useAppStore.getState().syncHostTaskTurn(update);
      } catch (error) {
        console.error("[local-mcp] Failed to sync host task turn", error, {
          workspaceId: update.workspaceId,
          taskId: update.taskId,
          turnId: update.turnId,
        });
      } finally {
        runningTaskTurns.delete(key);
        if (!disposed && pendingByTaskTurn.has(key)) {
          const latest = pendingByTaskTurn.get(key);
          const delay = latest?.done ? 0 : 50;
          const timer = window.setTimeout(() => {
            timerByTaskTurn.delete(key);
            void flush(key);
          }, delay);
          timerByTaskTurn.set(key, timer);
        }
      }
    };

    const unsubscribe = subscribeTaskTurnUpdates((update) => {
      if (update.done) {
        // The host recorded the turn's document revisions before this update.
        const { workspaces, recentRepositories } = useAppStore.getState();
        void refreshRegisteredWorkspaceDocumentActivity({
          workspaceId: update.workspaceId,
          workspaces,
          recentRepositories,
        });
      }
      const key = `${update.workspaceId}:${update.taskId}:${update.turnId}`;
      pendingByTaskTurn.set(
        key,
        mergeLocalMcpTaskTurnUpdates(pendingByTaskTurn.get(key), update),
      );
      const existingTimer = timerByTaskTurn.get(key);
      if (existingTimer !== undefined) {
        if (!update.done && update.eventType !== "started") {
          return;
        }
        window.clearTimeout(existingTimer);
        timerByTaskTurn.delete(key);
      }
      if (runningTaskTurns.has(key)) {
        return;
      }
      const delay = update.done || update.eventType === "started" ? 0 : 50;
      const timer = window.setTimeout(() => {
        timerByTaskTurn.delete(key);
        void flush(key);
      }, delay);
      timerByTaskTurn.set(key, timer);
    });

    return () => {
      disposed = true;
      unsubscribe();
      for (const timer of timerByTaskTurn.values()) {
        window.clearTimeout(timer);
      }
      timerByTaskTurn.clear();
      pendingByTaskTurn.clear();
    };
  }, []);

  useEffect(
    () =>
      window.api?.localMcp?.subscribeWorkspaceChanges?.((change) => {
        void syncHostWorkspaceChange(change).catch((error) => {
          console.error("[local-mcp] Failed to sync host workspace change", error, change);
        });
      }),
    [],
  );

  useEffect(() => {
    const connectorApi = window.api?.craneConnector;
    if (!connectorApi) {
      return;
    }
    const unsubscribeStatus = connectorApi.subscribeStatus?.(
      setCraneConnectorClientStatus,
    );
    const unsubscribeApproval = connectorApi.subscribeApprovalRequests?.(
      enqueueCraneDispatchApproval,
    );
    const unsubscribeJobUpdate = connectorApi.subscribeJobUpdates?.(
      (update) => {
        applyCraneDispatchJobUpdate(update);
        if (
          update.workspaceId &&
          update.taskId &&
          ["completed", "failed"].includes(update.state)
        ) {
          const state = useAppStore.getState();
          if (
            state.activeWorkspaceId === update.workspaceId &&
            state.activeTaskId === update.taskId
          ) {
            void state.refreshActiveManagedTask().catch(() => undefined);
          }
        }
      },
    );

    const pushConfig = (
      settings: ReturnType<typeof useAppStore.getState>["settings"],
    ) => {
      const connector = normalizeCraneConnectorSettings(
        settings.craneConnector,
      );
      if (!connector.enabled) {
        return;
      }
      void connectorApi
        .configure?.({
          enabled: true,
          baseUrl: connector.baseUrl,
          pollIntervalSeconds: connector.pollIntervalSeconds,
        })
        .then((result) => {
          if (result) {
            setCraneConnectorClientStatus(result.status);
          }
        })
        .catch(() => undefined);
    };

    const initialSettings = useAppStore.getState().settings;
    pushConfig(initialSettings);
    const unsubscribeStore = useAppStore.subscribe((state, previous) => {
      const current = normalizeCraneConnectorSettings(
        state.settings.craneConnector,
      );
      const prior = normalizeCraneConnectorSettings(
        previous.settings.craneConnector,
      );
      if (
        current.enabled === prior.enabled &&
        current.baseUrl === prior.baseUrl &&
        current.pollIntervalSeconds === prior.pollIntervalSeconds
      ) {
        return;
      }
      if (!current.enabled) {
        void connectorApi
          .configure?.({
            enabled: false,
            baseUrl: current.baseUrl,
            pollIntervalSeconds: current.pollIntervalSeconds,
          })
          .then((result) => {
            if (result) {
              setCraneConnectorClientStatus(result.status);
            }
          })
          .catch(() => undefined);
        return;
      }
      pushConfig(state.settings);
    });

    return () => {
      unsubscribeStatus?.();
      unsubscribeApproval?.();
      unsubscribeJobUpdate?.();
      unsubscribeStore();
    };
  }, []);

  // The tracker mirror has to be live before the surface opens: the top-bar
  // badge reads it, and a first open must not start from an empty list.
  useEffect(() => bootstrapTrackerIssuesClient(), []);

  useEffect(() => {
    pushLensSecurityConfig();
    const unsubscribe = useAppStore.subscribe((state, prevState) => {
      if (
        state.settings.lensAllowedHosts ===
          prevState.settings.lensAllowedHosts &&
        state.settings.lensBlockedHosts ===
          prevState.settings.lensBlockedHosts &&
        state.settings.lensDeveloperModeCdp ===
          prevState.settings.lensDeveloperModeCdp &&
        state.settings.lensCdpLocalHostExemption ===
          prevState.settings.lensCdpLocalHostExemption &&
        state.settings.lensSiteToolsEnabled ===
          prevState.settings.lensSiteToolsEnabled &&
        state.settings.lensCdpApprovedHosts ===
          prevState.settings.lensCdpApprovedHosts
      ) {
        return;
      }

      pushLensSecurityConfig();
    });
    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const setBootstrapStatus =
      useAppStore.getState().setPersistenceBootstrapStatus;
    const unsubscribeBootstrapStatus =
      window.api?.persistence?.subscribeBootstrapStatus?.((payload) => {
        setBootstrapStatus(payload);
      });
    void (async () => {
      const initialBootstrapStatus =
        await window.api?.persistence?.getBootstrapStatus?.();
      if (cancelled) {
        return;
      }
      if (initialBootstrapStatus) {
        setBootstrapStatus(initialBootstrapStatus);
      }
      await useAppStore.getState().hydrateRepositoryRegistry();
      if (cancelled) {
        return;
      }
      await useAppStore.getState().hydrateWorkspaces();
      if (cancelled) {
        return;
      }
      await useAppStore.getState().flushRepositoryRegistry();
      if (cancelled) {
        return;
      }
      // Notifications only need the workspace inventory. Starting them here
      // instead of after the provider probes below (CLI checks that take
      // seconds on a cold launch) shows the inbox as soon as workspaces load.
      void useAppStore.getState().hydrateNotifications();
      const state = useAppStore.getState();
      const runtimeOptions = {
        claudeAccountProfileId: state.settings.claudeAccountProfileId,
        codexAccountProfileId: state.settings.codexAccountProfileId,
        ...(state.settings.codexBinaryPath
          ? { codexBinaryPath: state.settings.codexBinaryPath }
          : {}),
        ...(state.settings.cursorBinaryPath
          ? { cursorBinaryPath: state.settings.cursorBinaryPath }
          : {}),
        ...(state.settings.kiroBinaryPath
          ? { kiroBinaryPath: state.settings.kiroBinaryPath }
          : {}),
        ...(state.settings.opencodeBinaryPath
          ? { opencodeBinaryPath: state.settings.opencodeBinaryPath }
          : {}),
      };
      await useAppStore.getState().refreshProviderAvailability();
      if (cancelled) return;
      void primeProviderModelCatalogs({
        cwd:
          state.workspacePathById[state.activeWorkspaceId] ??
          state.repositoryPath ??
          undefined,
        runtimeOptions,
      });
    })();
    const stopResume = watchResume(document, window, async () => {
      const state = useAppStore.getState();
      if (!state.hasHydratedWorkspaces) return;
      await Promise.allSettled([state.refreshProviderAvailability(), state.refreshRateLimits(), state.refreshActiveManagedTask()]);
    });
    const providerTimer = window.setInterval(() => {
      void useAppStore.getState().refreshProviderAvailability();
    }, 60000);
    const workspaceTimer = window.setInterval(() => {
      void useAppStore.getState().refreshWorkspaces();
    }, 30000);
    return () => {
      cancelled = true;
      unsubscribeBootstrapStatus?.();
      window.clearInterval(providerTimer);
      stopResume();
      window.clearInterval(workspaceTimer);
    };
  }, []);

  useEffect(() => {
    let timer: number | null = null;

    const scheduleSnapshotFlush = (
      state: ReturnType<typeof useAppStore.getState>,
      delayMs: number,
    ) => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (!state.hasHydratedWorkspaces || !state.activeWorkspaceId) {
        return;
      }
      timer = window.setTimeout(() => {
        timer = null;
        void useAppStore.getState().flushActiveWorkspaceSnapshot().catch(() => {});
      }, delayMs);
    };

    scheduleSnapshotFlush(useAppStore.getState(), 1200);
    const unsubscribe = useAppStore.subscribe((state, prevState) => {
      if (
        state.hasHydratedWorkspaces === prevState.hasHydratedWorkspaces &&
        state.activeWorkspaceId === prevState.activeWorkspaceId &&
        state.workspaceSnapshotVersion === prevState.workspaceSnapshotVersion &&
        state.promptDraftPersistenceVersion ===
          prevState.promptDraftPersistenceVersion
      ) {
        return;
      }
      const structuralChange =
        state.hasHydratedWorkspaces !== prevState.hasHydratedWorkspaces ||
        state.activeWorkspaceId !== prevState.activeWorkspaceId ||
        state.workspaceSnapshotVersion !== prevState.workspaceSnapshotVersion;
      scheduleSnapshotFlush(state, structuralChange ? 1200 : 5000);
    });

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      unsubscribe();
    };
  }, []);

  // Durability at quit: main asks for a flush and awaits the acknowledgement
  // before it compacts and closes the store, so this replaces the former
  // blocking `upsertWorkspaceSync` call in `beforeunload`.
  useEffect(() => {
    const subscribe = window.api?.persistence?.onFlushRequested;
    if (!subscribe) {
      return;
    }
    return subscribe(({ requestId }) => {
      void (async () => {
        let success = false;
        try {
          success = await flushPersistenceForQuit({
            flushStores: async () => {
              flushComposers();
              const tarsDraft = flushTarsDraftForQuit();
              await Promise.all([
                useAppStore.getState().flushActiveWorkspaceSnapshot(),
                useAppStore.getState().flushRepositoryRegistry(),
                // Awaited with the other stores; its failure is reported after them, so it never cuts their writes short.
                tarsDraft.catch(() => {}),
              ]);
              await flushPendingSnapshotPersists();
              // A Tars draft that could not be saved fails the flush like any other store: main offers Retry or Quit without saving.
              await tarsDraft;
            },
          });
        } catch (error) {
          console.error("[persistence] quit flush failed", error);
        } finally {
          // Report completion separately from success so main can offer retry.
          void window.api?.persistence?.notifyFlushComplete?.({ requestId, success });
        }
      })();
    });
  }, []);

  // `beforeunload` cannot await, so it stays a best-effort nudge for reloads
  // and window closes that bypass the main-process quit path.
  useEffect(() => {
    const onBeforeUnload = () => {
      flushAppStorePersistence();
      void useAppStore.getState().flushActiveWorkspaceSnapshot().catch(() => {});
      void flushPendingSnapshotPersists().catch(() => {});
      void useAppStore.getState().flushRepositoryRegistry().catch((error) => {
        console.error("[persistence] repository registry save failed", error);
      });
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, []);

  useEffect(() => {
    let timer: number | null = null;
    const flush = () => {
      timer = null;
      void useAppStore.getState().flushRepositoryRegistry().catch((error) => {
        console.error("[persistence] repository registry save failed", error);
      });
    };
    const unsubscribe = useAppStore.subscribe((state, prevState) => {
      if (
        state.repositoryPath === prevState.repositoryPath &&
        state.repositoryName === prevState.repositoryName &&
        state.activeWorkspaceId === prevState.activeWorkspaceId &&
        state.workspaces === prevState.workspaces &&
        state.recentRepositories === prevState.recentRepositories &&
        state.workspaceBranchById === prevState.workspaceBranchById &&
        state.workspacePathById === prevState.workspacePathById &&
        state.workspaceDefaultById === prevState.workspaceDefaultById
      ) {
        return;
      }
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      timer = window.setTimeout(flush, 300);
    });
    return () => {
      if (timer !== null) {
        window.clearTimeout(timer);
      }
      unsubscribe();
    };
  }, []);

  return (
    <TooltipProvider>
      <AppShell />
      <WorkspaceSaveNotice />
      <RestartContinuationNotice />
      <LensCdpApprovalDialog />
      <CraneDispatchApprovalDialog />
      <InlineRenderPreviewContextSync />
    </TooltipProvider>
  );
}
