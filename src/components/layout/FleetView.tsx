import { FleetBridge } from "./FleetBridge";
import { GlobalPageHeader } from "@/components/system/GlobalPageHeader";
import { OpenPathDialog } from "@/components/layout/OpenPathDialog";
import { i18n, useTranslation } from "@/i18n";
import { useAgentAssignmentsSync } from "@/store/agent-assignments-store";
import { FolderTree, ListChecks, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import type { FleetWorkspaceCardView } from "./FleetWorkspaceCard";
import { useFleetAttention } from "@/store/fleet-attention-store";
import { useFleetTaskRows } from "./FleetTaskTable";
import { resetFleetWorkspaceShells } from "@/store/fleet-workspace-shells-store";
import { Button, Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui";
import { sx } from "@/components/aui/utils/stylex";
import { fleetStyles as styles } from "./fleet-view.styles";
import { useAppStore } from "@/store/app.store";
import { useTarsSnapshotRefresh } from "@/store/tars-snapshot-store";

type FleetRepositoryView = {
  repositoryPath: string;
  repositoryName: string;
  isCurrent: boolean;
  workspaces: FleetWorkspaceCardView[];
};

const FLEET_CLOCK_TICK_MS = 60_000;

function useFleetRepositories() {
  const [
    currentRepositoryPath,
    currentRepositoryName,
    workspaces,
    recentRepositories,
    workspaceDefaultById,
    workspaceBranchById,
  ] = useAppStore(
    useShallow(
      (state) =>
        [
          state.repositoryPath,
          state.repositoryName,
          state.workspaces,
          state.recentRepositories,
          state.workspaceDefaultById,
          state.workspaceBranchById,
        ] as const,
    ),
  );

  return useMemo(() => {
    const currentRepository = currentRepositoryPath
      ? ({
          repositoryPath: currentRepositoryPath,
          repositoryName: currentRepositoryName ?? "project",
          isCurrent: true,
          workspaces: workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(workspaceDefaultById[workspace.id]),
            branch: workspaceBranchById[workspace.id],
          })),
        } satisfies FleetRepositoryView)
      : null;

    const rememberedRepositories = recentRepositories.map(
      (repository) =>
        ({
          repositoryPath: repository.repositoryPath,
          repositoryName: repository.repositoryName,
          isCurrent: repository.repositoryPath === currentRepositoryPath,
          workspaces: repository.workspaces.map((workspace) => ({
            id: workspace.id,
            name: workspace.name,
            isDefault: Boolean(repository.workspaceDefaultById[workspace.id]),
            branch: repository.workspaceBranchById[workspace.id],
          })),
        }) satisfies FleetRepositoryView,
    );

    if (!currentRepository) {
      return rememberedRepositories;
    }
    const hasCurrentRepository = rememberedRepositories.some(
      (repository) => repository.repositoryPath === currentRepositoryPath,
    );
    if (!hasCurrentRepository) {
      return [...rememberedRepositories, currentRepository];
    }
    return rememberedRepositories.map((repository) =>
      repository.repositoryPath === currentRepositoryPath ? currentRepository : repository,
    );
  }, [
    currentRepositoryName,
    currentRepositoryPath,
    recentRepositories,
    workspaceBranchById,
    workspaceDefaultById,
    workspaces,
  ]);
}

/** Re-render on a coarse clock so dormancy thresholds age without a reload. */
function useCoarseClock() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), FLEET_CLOCK_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return nowMs;
}

export function FleetView() {
  const { t: tI18n } = useTranslation(["fleet", "workspace"]);
  useAgentAssignmentsSync();
  // One read when Fleet opens, for its owner labels; controls read ownership again.
  useTarsSnapshotRefresh();
  const repositories = useFleetRepositories();
  const [openPath, setOpenPath] = useState(false);
  const openRepositoryFromPath = useAppStore((state) => state.openRepositoryFromPath);
  const close = useAppStore((state) => state.closeFleetView);
  const items = useFleetAttention((snapshot) => snapshot.items);
  const queue = useFleetAttention((snapshot) => snapshot.queueStatus);
  const nowMs = useCoarseClock();
  const tasks = useFleetTaskRows({ repositories, filter: "all", searchQuery: "", nowMs });
  useEffect(() => () => resetFleetWorkspaceShells(), []);

  return (
    <div className={sx(styles.root)}>
      <GlobalPageHeader title={tI18n("fleet:fleetView.fleetView")} titleIcon={<ListChecks />}
        actions={<Button type="button" variant="ghost" size="sm" xstyle={styles.headerIconAction}
          data-testid="close-fleet-view" aria-label={tI18n("fleet:fleetView.accessibility.closeFleetView")} onClick={close}>
          <X className={sx(styles.closeIcon)} />
        </Button>} />
      <OpenPathDialog open={openPath} onOpenChange={setOpenPath} onSubmitPath={(inputPath) => openRepositoryFromPath({ inputPath })} onBrowse={async () => { await useAppStore.getState().createRepository({}); setOpenPath(false); }} />
      {repositories.length === 0 ? <Empty><EmptyHeader><EmptyMedia variant="icon"><FolderTree /></EmptyMedia><EmptyTitle>{tI18n("fleet:fleetView.noWorkspaces")}</EmptyTitle><EmptyDescription>{tI18n("fleet:fleetView.openARepositoryOrWorkspaceToSee")}</EmptyDescription></EmptyHeader><Button onClick={() => setOpenPath(true)}>{i18n.t("workspace:welcome.openRepository")}</Button></Empty> : (
        <FleetBridge rows={tasks.rows} items={items} nowMs={nowMs} owners={tasks.ownerByKey}
          checking={queue === "checking" || tasks.load.pending.length > 0}
          incomplete={queue === "incomplete" || tasks.load.failed.length > 0}
          retry={tasks.retry} onClose={close} />
      )}
    </div>
  );
}
