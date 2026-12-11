import { useEffect, useMemo, useRef, useState } from "react";
import { Checkbox } from "@/components/aui/components/Checkbox";
import { sx } from "@/components/aui/utils/stylex";
import { Button } from "@/components/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import { toast } from "@/lib/notifications/toast";
import {
  loadDirectionDraft,
  saveDirectionDraft,
} from "@/lib/workspace-direction-draft-client";
import {
  WORKSPACE_INFORMATION_RESET_SECTIONS,
  countWorkspaceInformationResetItems,
  type WorkspaceInformationResetSection,
} from "@/lib/workspace-information-reset";
import { listWorkspaceDocumentFilePaths } from "@/lib/workspace-document-file-paths";
import { WORKSPACE_INFORMATION_SECTION_LABELS } from "@/lib/workspace-information-sections";
import {
  archiveWorkspacePlans,
  restoreWorkspacePlans,
} from "@/lib/workspace-plan-archive-client";
import { useAppStore } from "@/store/app.store";
import {
  WorkspaceInformationResetAbortedError,
  runWorkspaceInformationReset,
  undoWorkspaceInformationReset,
  type WorkspaceInformationResetDeps,
  type WorkspaceInformationResetOutcome,
} from "./workspace-information-reset-action";
import { workspaceInformationResetDialogStyles as styles } from "./workspace-information-reset-dialog.styles";

const storeResetDeps: WorkspaceInformationResetDeps = {
  getActiveWorkspaceId: () => useAppStore.getState().activeWorkspaceId,
  updateWorkspaceInformation: (updater) =>
    useAppStore.getState().updateWorkspaceInformation({ updater }),
  clearWorkspaceIntentCompliance: (workspaceId) =>
    useAppStore.getState().clearWorkspaceIntentCompliance({ workspaceId }),
  notifyWorkspacePlansChanged: () =>
    useAppStore.getState().notifyWorkspacePlansChanged(),
  archiveWorkspacePlans,
  restoreWorkspacePlans,
  loadDirectionDraft,
  saveDirectionDraft,
  notifyDirectionDraftChanged: (workspaceId) =>
    useAppStore.getState().bumpDirectionDraftEpoch({ workspaceId }),
};

type PlanCount = number | "loading" | "error";

export function WorkspaceInformationResetDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspaceId: string;
  workspacePath: string;
}) {
  const { t } = useTranslation(["workspace", "common"]);
  // While a reset runs, Escape and the overlay must not unmount the body: the
  // run would lose its toasts and a second reset could start.
  const busyRef = useRef(false);
  return (
    <Dialog
      open={props.open}
      onOpenChange={(next) => {
        if (!next && busyRef.current) return;
        props.onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("workspace:workspaceInformationReset.title")}</DialogTitle>
          <DialogDescription>
            {t("workspace:workspaceInformationReset.description")}
          </DialogDescription>
        </DialogHeader>
        {props.open ? (
          <WorkspaceInformationResetBody
            workspaceId={props.workspaceId}
            workspacePath={props.workspacePath}
            busyRef={busyRef}
            onClose={() => props.onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function WorkspaceInformationResetBody(props: {
  workspaceId: string;
  workspacePath: string;
  busyRef: { current: boolean };
  onClose: () => void;
}) {
  const { workspaceId, workspacePath, busyRef, onClose } = props;
  const { t } = useTranslation(["workspace", "common"]);
  const information = useAppStore((state) => state.workspaceInformation);
  // A stored shared-instructions draft counts as Direction content even when
  // nothing has been saved yet, so a draft-only workspace can still reset it.
  const [hasStoredDraft, setHasStoredDraft] = useState(false);
  const counts = useMemo(() => {
    const base = countWorkspaceInformationResetItems(information);
    return hasStoredDraft && base.direction === 0 ? { ...base, direction: 1 } : base;
  }, [information, hasStoredDraft]);
  // Every section starts checked; empty ones are disabled and skipped below.
  const [selected, setSelected] = useState<ReadonlySet<WorkspaceInformationResetSection>>(
    () => new Set(WORKSPACE_INFORMATION_RESET_SECTIONS),
  );
  const [includePlans, setIncludePlans] = useState(true);
  const [planCount, setPlanCount] = useState<PlanCount>("loading");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    listWorkspaceDocumentFilePaths(workspacePath).then(
      (paths) => {
        if (live) setPlanCount(paths.current.length + paths.legacy.length);
      },
      () => {
        if (live) setPlanCount("error");
      },
    );
    return () => {
      live = false;
    };
  }, [workspacePath]);

  useEffect(() => {
    let live = true;
    loadDirectionDraft(workspaceId).then(
      (draft) => {
        if (live) setHasStoredDraft(draft !== null);
      },
      () => {
        // An unreadable draft is left alone by the reset anyway.
      },
    );
    return () => {
      live = false;
    };
  }, [workspaceId]);

  const sections = WORKSPACE_INFORMATION_RESET_SECTIONS.filter(
    (section) => selected.has(section) && counts[section] > 0,
  );
  const plansAvailable = typeof planCount === "number" && planCount > 0;
  const plansChosen = includePlans && plansAvailable;
  const canReset = !busy && (sections.length > 0 || plansChosen);

  const toggle = (section: WorkspaceInformationResetSection, checked: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      if (checked) next.add(section);
      else next.delete(section);
      return next;
    });
  };

  const sectionLabel = (section: WorkspaceInformationResetSection) =>
    section === "direction"
      ? t("workspace:workspaceInformationReset.direction")
      : WORKSPACE_INFORMATION_SECTION_LABELS[section];

  const reset = async () => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    let outcome: WorkspaceInformationResetOutcome;
    try {
      outcome = await runWorkspaceInformationReset({
        workspaceId,
        workspacePath,
        sections,
        includePlans: plansChosen,
        deps: storeResetDeps,
      });
    } catch (error) {
      busyRef.current = false;
      setBusy(false);
      onClose();
      const aborted = error instanceof WorkspaceInformationResetAbortedError ? error : null;
      toast.error(
        t(
          aborted?.rollbackFailed
            ? "workspace:workspaceInformationReset.rollbackFailed"
            : aborted?.reason === "workspaceChanged"
              ? "workspace:workspaceInformationReset.workspaceChanged"
              : "workspace:workspaceInformationReset.failed",
        ),
      );
      return;
    }
    busyRef.current = false;
    setBusy(false);
    onClose();
    if (outcome.planArchiveFailed) {
      toast.error(t("workspace:workspaceInformationReset.planArchiveFailed"));
    }
    if (outcome.directionDraftClearFailed) {
      toast.error(t("workspace:workspaceInformationReset.directionDraftClearFailed"));
    }
    if (
      outcome.snapshot.sections.length === 0 &&
      outcome.planMoves.length === 0 &&
      !outcome.directionDraft
    ) {
      return;
    }
    offerUndoToast(t("workspace:workspaceInformationReset.done"), {
      undoLabel: t("workspace:workspaceInformationReset.undo"),
      onUndo: () => {
        void undoWorkspaceInformationReset({
          workspaceId,
          workspacePath,
          outcome,
          deps: storeResetDeps,
        }).then(
          (result) => {
            if (!result.stateRestored) {
              toast.error(t("workspace:workspaceInformationReset.undoWorkspaceChanged"));
            }
            if (result.planRestoreFailed) {
              toast.error(t("workspace:workspaceInformationReset.undoPlansFailed"));
            }
            if (result.skippedPlans > 0) {
              toast.error(
                t("workspace:workspaceInformationReset.undoSkippedPlans", {
                  count: result.skippedPlans,
                }),
              );
            }
          },
          () => toast.error(t("workspace:workspaceInformationReset.undoFailed")),
        );
      },
    });
  };

  const planCountText =
    planCount === "loading"
      ? t("workspace:workspaceInformationReset.plansLoading")
      : planCount === "error"
        ? t("workspace:workspaceInformationReset.plansUnavailable")
        : String(planCount);

  return (
    <>
      <ul className={sx(styles.list)} data-information-reset-sections="">
        {WORKSPACE_INFORMATION_RESET_SECTIONS.map((section) => {
          const count = counts[section];
          return (
            <li key={section} className={sx(styles.row)}>
              <Checkbox
                label={sectionLabel(section)}
                checked={count > 0 && selected.has(section)}
                disabled={busy || count === 0}
                onCheckedChange={(checked) => toggle(section, checked === true)}
              />
              <span className={sx(styles.count)}>{count}</span>
            </li>
          );
        })}
        <li className={sx(styles.row)}>
          <Checkbox
            label={WORKSPACE_INFORMATION_SECTION_LABELS.plans}
            checked={plansChosen}
            disabled={busy || !plansAvailable}
            onCheckedChange={(checked) => setIncludePlans(checked === true)}
          />
          <span className={sx(styles.count)}>{planCountText}</span>
        </li>
      </ul>
      <DialogFooter>
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          {t("common:actions.cancel")}
        </Button>
        <Button variant="destructive" disabled={!canReset} onClick={() => void reset()}>
          {t("workspace:workspaceInformationReset.reset")}
        </Button>
      </DialogFooter>
    </>
  );
}
