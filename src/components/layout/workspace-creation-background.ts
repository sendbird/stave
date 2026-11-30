import { toast } from "@/components/ui";
import { i18n } from "@/i18n";
import {
  WORKSPACE_CREATION_STEPS,
  useWorkspaceCreationStore,
} from "@/store/workspace-creation-progress";

/**
 * Reports the next failure of a preparation that went on after its dialog
 * closed. It watches the preparation itself, not the creation request, so a
 * retry started in the dialog that fails after the dialog closed is reported
 * too. It stops at that failure, whose logs and retry stay on the workspace's
 * own page, or once the preparation finishes.
 */
export function reportBackgroundedPreparationFailure(args: {
  workspaceId: string;
  /** Used when the preparation has no branch name, such as a pull request checkout. */
  fallbackName: string;
}) {
  const stop = useWorkspaceCreationStore.subscribe((state) => {
    const progress = state.byId[args.workspaceId];
    if (!progress) {
      stop();
      return;
    }
    const failed = WORKSPACE_CREATION_STEPS.find((step) => progress.steps[step].status === "failed");
    if (!failed) return;
    stop();
    toast.error(
      i18n.t("workspace:creationProgress.backgroundFailed", { name: progress.branch || args.fallbackName }),
      // A command's own error usually ends its output, after progress lines such as
      // "Resolving dependencies"; the full log stays on the workspace's page.
      { description: progress.steps[failed].detail?.split("\n").filter((line) => line.trim()).slice(-3).join("\n") },
    );
  });
}
