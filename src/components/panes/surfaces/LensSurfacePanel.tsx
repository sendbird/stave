import { i18n, useTranslation } from "@/i18n";
import * as stylex from "@stylexjs/stylex";
import { sx } from "@/components/aui/utils/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { TooltipProvider, toast } from "@/components/ui";
import {
  type LensDownloadEntry,
  type LensDownloadEventPayload,
  type LensSourceMappingConfig,
} from "@/lib/lens/lens.types";
import {
  matchesSession,
  mergeDownloadEntry,
  type LensPanelTab,
} from "@/lib/lens/lens-log-format";
import { LensFeedbackTray } from "./lens/LensFeedbackTray";
import { LensAutomationStatus } from "./lens/LensAutomationStatus";
import { LensChrome } from "@/components/panes/surfaces/lens/LensChrome";
import { LensConsoleWorkbench } from "@/components/panes/surfaces/lens/LensConsoleWorkbench";
import { LensNetworkWorkbench } from "@/components/panes/surfaces/lens/LensNetworkWorkbench";
import { LensPreviewSurface } from "@/components/panes/surfaces/lens/LensPreviewSurface";
import { useLensWorkspacePorts } from "@/components/panes/surfaces/lens/useLensWorkspacePorts";
import { clearLensRestore, lensRestoreKey, useLensRestoreStore } from "@/components/panes/lens-restore-state";
import { retryLensRestore } from "@/components/panes/closed-tab-history";
import { useLensAnnotationSync } from "@/components/panes/surfaces/lens/useLensAnnotationSync";
import { useLensDiagnosticsLog } from "@/components/panes/surfaces/lens/useLensDiagnosticsLog";
import { useLensOverlayModes } from "@/components/panes/surfaces/lens/useLensOverlayModes";
import {
  useLensSession,
  type LensRestoredSessionState,
} from "@/components/panes/surfaces/lens/useLensSession";
import { useLensDomSurfaceHost } from "@/components/panes/surfaces/lens/useLensDomSurfaceHost";
import { useLensPanelOwnerWorkspaceId } from "@/components/panes/surfaces/lens/useLensPanelOwnerWorkspaceId";
import { useLensFullView } from "@/components/panes/surfaces/lens/useLensFullView";
import { useLensPageLinks } from "@/components/panes/surfaces/lens/useLensPageLinks";
import { getLensGuestViewportWidth, subscribeLensGuestViewport } from "@/lib/lens/lens-guest-host";
import type { LensViewportWidth } from "@/lib/lens/lens-viewport";
import { parsePanePanelId } from "@/lib/panes/types";
import { useAppStore } from "@/store/app.store";

/**
 * Dockview panel wrapper for one lens (embedded browser) session. The panel
 * id encodes the lensSessionId; every `window.api.lens.*` call below is
 * scoped to that session so multiple lens tabs can coexist (and even be
 * visible simultaneously in separate groups).
 */
export function LensSurfacePanel(props: IDockviewPanelProps) {
  useTranslation();
  const surface = parsePanePanelId(props.api.id);
  if (surface?.kind !== "lens") {
    return null;
  }
  return (
    <LensSessionSurface
      key={surface.lensSessionId}
      lensSessionId={surface.lensSessionId}
      panelApi={props.api}
      containerApi={props.containerApi}
    />
  );
}

function LensSessionSurface(args: {
  lensSessionId: string;
  panelApi: IDockviewPanelProps["api"];
  containerApi: IDockviewPanelProps["containerApi"];
}) {
  useTranslation();
  const { lensSessionId, panelApi, containerApi } = args;
  const fullView = useLensFullView({ panelApi, containerApi });
  // Keep the store subscription primitive-only. Returning a nested object here
  // causes a fresh selector snapshot on every render, which can trigger React
  // 19 ref/update loops on tooltip-heavy surfaces like Lens.
  const [
    activeWorkspaceId,
    repositoryPath,
    activeTaskId,
    lensSourceMappingHeuristic,
    lensSourceMappingReactDebugSource,
    lensSessionScope,
    visualCommentShortcut,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.activeWorkspaceId,
          state.repositoryPath,
          state.activeTaskId,
          state.settings.lensSourceMappingHeuristic,
          state.settings.lensSourceMappingReactDebugSource,
          state.settings.lensSessionScope,
          state.settings.visualCommentShortcut,
        ] as const,
    ),
  );
  // The workspace this panel was mounted for, not whichever one is active.
  // Dockview rebuilds every panel on a workspace switch, but the old panel is
  // still mounted for the render that carries the new active id; following
  // that id would make it address another workspace's session of the same
  // name for a frame.
  const workspaceId = useLensPanelOwnerWorkspaceId(activeWorkspaceId);
  // Whether this session's tab still exists in the store. It flips to false
  // when the tab is closed (possibly via a path that bypassed
  // `closePaneSurface`), which is the cue to tear down the backing session.
  const isTabOpen = useAppStore(
    useCallback(
      (state) => state.lensTabs.some((tab) => tab.id === lensSessionId),
      [lensSessionId],
    ),
  );

  const sourceMappingConfig = useMemo(
    () =>
      ({
        heuristic: lensSourceMappingHeuristic,
        reactDebugSource: lensSourceMappingReactDebugSource,
      }) satisfies LensSourceMappingConfig,
    [lensSourceMappingHeuristic, lensSourceMappingReactDebugSource],
  );

  const hasLensApi = Boolean(window.api?.lens);
  const viewportWidth = useSyncExternalStore(
    subscribeLensGuestViewport,
    () => workspaceId ? getLensGuestViewportWidth({ workspaceId, lensSessionId }) : "fit",
  );
  const setViewportWidth = async (width: LensViewportWidth) => {
    if (!workspaceId) return;
    try {
      const result = await window.api?.lens?.setViewportWidth?.({ workspaceId, lensSessionId, width });
      if (result?.ok) return;
    } catch {
      // IPC can fail while the session or window closes.
    }
    toast.error(i18n.t("lens:lensChrome.viewportResizeFailed"));
  };

  const [downloads, setDownloads] = useState<LensDownloadEntry[]>([]);
  const [lensPanelTab, setLensPanelTab] = useState<LensPanelTab>("preview");

  const { setAnnotations } = useLensAnnotationSync({
    activeTaskId,
    hasLensApi,
    lensSessionId,
    sourceMappingConfig,
    workspaceId,
  });
  const overlayModes = useLensOverlayModes({
    activeTaskId,
    hasLensApi,
    lensSessionId,
    sourceMappingConfig,
    visualCommentShortcut,
    workspaceId,
  });
  const {
    setIsAnnotationModeActive,
    setIsBoxInspectActive,
    toggleAnnotationMode,
  } = overlayModes;

  // How the guest page is presented. The panel never learns what presenting
  // costs; it hands this to the session below, which reports when a guest
  // exists.
  const surface = useLensDomSurfaceHost({
    hasLensApi,
    lensPanelTab,
    lensSessionId,
    onVisualCommentShortcut: toggleAnnotationMode,
    panelApi,
    visualCommentShortcut,
    workspaceId,
  });

  // Registered a render-step late, and it has to be. The diagnostics log is
  // keyed on this session's URL, so it cannot be created before
  // `useLensSession` — which means its per-generation reset does not exist yet
  // at that hook's call site. Assigning through a ref during the same render
  // keeps the reset a single synchronous fan-out that runs before any IPC,
  // which is the property the whole reset ordering rests on.
  const resetDiagnosticsRef = useRef<() => void>(() => {});

  const handleSessionReset = useCallback(() => {
    setAnnotations([]);
    setIsAnnotationModeActive(false);
    setIsBoxInspectActive(false);
    resetDiagnosticsRef.current();
    setLensPanelTab("preview");
  }, [setAnnotations, setIsAnnotationModeActive, setIsBoxInspectActive]);

  const handleSessionRestored = useCallback(
    (state: LensRestoredSessionState) => {
      setIsAnnotationModeActive(state.annotationModeActive);
      setIsBoxInspectActive(state.boxInspectModeActive);
    },
    [setIsAnnotationModeActive, setIsBoxInspectActive],
  );

  const session = useLensSession({
    hasLensApi,
    isTabOpen,
    lensSessionId,
    lensSessionScope,
    onAnnotationsRestored: setAnnotations,
    onSessionReset: handleSessionReset,
    onSessionRestored: handleSessionRestored,
    repositoryPath,
    surface,
    workspaceId,
  });
  const { isLoading, lastLoadError, setLastLoadError, url } = session;
  const isBlank = !url || url === "about:blank";
  // An empty Lens lists the servers this panel's own workspace runs; a list read for another workspace is never shown.
  const runningServers = useLensWorkspacePorts({ workspaceId, enabled: hasLensApi && isBlank && lensPanelTab === "preview" && !isLoading && !lastLoadError });
  // A reopened tab's page restore, tracked apart from the tab: a failure says how it failed, and only a live session retries.
  const restore = useLensRestoreStore((state) => workspaceId ? state.byKey[lensRestoreKey(workspaceId, lensSessionId)] : undefined);
  const restoreFailure = restore?.status === "failed" && restore.failure ? { failure: restore.failure, url: restore.url,
    onRetry: restore.failure === "navigation" ? () => { void retryLensRestore(restore.workspaceId, restore.lensSessionId); } : undefined } : null;
  useEffect(() => {
    // Any page that loaded since (the retry, or an address the user opened) settles the restore.
    if (restore?.status === "failed" && !isBlank && !isLoading && !lastLoadError) clearLensRestore(restore.workspaceId, restore.lensSessionId);
  }, [restore, isBlank, isLoading, lastLoadError]);

  const diagnostics = useLensDiagnosticsLog({
    hasLensApi,
    lensPanelTab,
    lensSessionId,
    setLastLoadError,
    url,
    workspaceId,
  });
  resetDiagnosticsRef.current = diagnostics.resetForSession;
  const {
    consoleBufferedCount,
    consoleEntries,
    networkBufferedCount,
    networkEntries,
  } = diagnostics;

  useEffect(() => {
    setDownloads([]);
    if (!workspaceId || !hasLensApi) {
      return;
    }

    let cancelled = false;
    void window.api?.lens
      ?.listDownloads?.({ workspaceId, lensSessionId })
      .then((result) => {
        if (!cancelled && result?.ok && result.entries) {
          setDownloads(result.entries.slice(-20));
        }
      });

    const unsubscribe = window.api?.lens?.subscribeDownloadEvents?.(
      (payload: LensDownloadEventPayload) => {
        if (!matchesSession(payload, workspaceId, lensSessionId)) {
          return;
        }
        setDownloads((current) => mergeDownloadEntry(current, payload.entry));
      },
    );

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [hasLensApi, lensSessionId, workspaceId]);

  const saveScreenshot = useCallback(
    async (fullPage: boolean) => {
      if (!workspaceId || !hasLensApi) {
        return;
      }

      const result = await window.api?.lens?.saveScreenshot?.({
        workspaceId,
        lensSessionId,
        options: { fullPage },
      });

      if (!result?.ok) {
        toast.error(i18n.t("lens:lensSurfacePanel.screenshotFailed"), {
          description: result?.message ?? i18n.t("lens:lensSurfacePanel.lensCouldNotSaveTheScreenshot"),
        });
        return;
      }

      toast.success(i18n.t("lens:lensSurfacePanel.screenshotSaved"), {
        description: result.path,
      });
    },
    [hasLensApi, lensSessionId, workspaceId],
  );

  const downloadPageAssets = useCallback(async () => {
    if (!workspaceId || !hasLensApi) {
      return;
    }

    const result = await window.api?.lens?.downloadPageAssets?.({
      workspaceId,
      lensSessionId,
    });

    if (!result?.ok) {
      toast.error(i18n.t("lens:lensSurfacePanel.downloadFailed"), {
        description: result?.message ?? i18n.t("lens:lensSurfacePanel.lensCouldNotDownloadPageAssets"),
      });
      return;
    }

    const count = result.entries?.length ?? 0;
    const failed = result.errors?.length ?? 0;
    toast.success(i18n.t("lens:lensSurfacePanel.pageAssetsDownloaded"), {
      description:
        failed > 0
          ? i18n.t("lens:lensSurfacePanel.savedSkipped", { value1: count, value2: failed })
          : i18n.t("lens:lensSurfacePanel.assetSaved", { count: count }),
    });
  }, [hasLensApi, lensSessionId, workspaceId]);

  const openDownloadInFinder = useCallback((savePath: string) => {
    void window.api?.shell?.showInFinder?.({ path: savePath });
  }, []);

  const pageLinks = useLensPageLinks(url);

  const lensPageActionDisabled = !hasLensApi || url === "about:blank";
  const pickerDisabled = lensPageActionDisabled || !activeTaskId;
  const pickerTooltip = useMemo(() => {
    if (overlayModes.isPickerActive) {
      return i18n.t("lens:lensSurfacePanel.pickModeIsActiveClickAnElement");
    }
    if (!hasLensApi) {
      return i18n.t("lens:lensSurfacePanel.lensIsOnlyAvailableInTheElectron");
    }
    if (!activeTaskId) {
      return i18n.t("lens:lensSurfacePanel.selectATaskFirstSoLensCan");
    }
    if (url === "about:blank") {
      return i18n.t("lens:lensSurfacePanel.openAPageFirst");
    }
    return i18n.t("lens:lensSurfacePanel.pickAnElementAndAppendACompact");
  }, [activeTaskId, hasLensApi, overlayModes.isPickerActive, url, i18n.language]);

  return (
    <TooltipProvider delay={120}>
      <div
        className={sx(styles.root)}
        data-testid="lens-surface-panel"
        data-lens-session-id={lensSessionId}
      >
        <LensChrome
          capture={{
            downloadPageAssets,
            downloads,
            openDownloadInFinder,
            saveScreenshot,
          }}
          consoleEntryCount={consoleEntries.length + consoleBufferedCount}
          fullView={fullView}
          pageLinks={pageLinks}
          hasLensApi={hasLensApi}
          lensPageActionDisabled={lensPageActionDisabled}
          navigation={session}
          networkEntryCount={networkEntries.length + networkBufferedCount}
          onFloatingSurfaceOpenChange={surface.setFloatingSurfaceOpen}
          onPanelTabChange={setLensPanelTab}
          overlayModes={overlayModes}
          panelTab={lensPanelTab}
          viewport={{ width: viewportWidth, setWidth: setViewportWidth }}
          picker={{ disabled: pickerDisabled, tooltip: pickerTooltip }}
        />

        <LensAutomationStatus key={workspaceId} workspaceId={workspaceId} lensSessionId={lensSessionId} />
        {/*
          Carries the page background behind the guest, so the moment before a
          page paints reads as part of the page rather than as a hole.
        */}
        <div className={sx(styles.body)}>
          {lensPanelTab === "preview" ? (
            <LensPreviewSurface
              chromeLayer={surface.chromeLayer}
              hasLensApi={hasLensApi}
              isLoading={isLoading}
              lastLoadError={lastLoadError}
              isBlank={isBlank}
              restoreFailure={restoreFailure}
              runningServers={runningServers ? { ports: runningServers, onOpen: (server) => {
                // Only while this panel still belongs to the active workspace and still shows nothing.
                if (useAppStore.getState().activeWorkspaceId !== workspaceId || !isBlank) return;
                void session.navigate(server.url);
              } } : null}
              onEnterAddress={() => session.urlInputRef.current?.focus()}
              onRetry={session.reload}
              onOpenTools={() => {
                const state = useAppStore.getState();
                if (state.activeWorkspaceId !== workspaceId) return;
                state.setLayout({ patch: { sidebarOverlayVisible: true, sidebarOverlayTab: "scripts" } });
              }}
              placeholderRef={surface.placeholderRef}
            />
          ) : lensPanelTab === "console" ? (
            <LensConsoleWorkbench
              diagnostics={diagnostics}
              lensPageActionDisabled={lensPageActionDisabled}
            />
          ) : (
            <LensNetworkWorkbench
              diagnostics={diagnostics}
              lensPageActionDisabled={lensPageActionDisabled}
            />
          )}
        </div>
        {lensPanelTab === "preview" && activeTaskId ? <LensFeedbackTray key={`${workspaceId}:${activeTaskId}`} workspaceId={workspaceId} lensSessionId={lensSessionId} taskId={activeTaskId} sourceMappingConfig={sourceMappingConfig} onReload={session.reload} onNavigate={session.navigate} /> : null}
      </div>
    </TooltipProvider>
  );
}

const styles = stylex.create({
root: {display:"flex",height:"100%",minHeight:0,flexDirection:"column",overflow:"hidden",backgroundColor:vars["--aui-color-canvas-subtle"]},
body: {position:"relative",minHeight:0,flex:1,overflow:"hidden",backgroundColor:vars["--aui-color-canvas"]}
});
