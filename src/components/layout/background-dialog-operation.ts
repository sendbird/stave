import { i18n } from "@/i18n";
import { toast } from "@/lib/notifications/toast";
import { useAppStore } from "@/store/app.store";

const modalSelector = '[role="dialog"][aria-modal="true"]:not([data-ending-style])';

/** Keep confirmation feedback outside the modal while the pinned request runs. */
export function startBackgroundDialogOperation(title: string) {
  const origin = useAppStore.getState();
  const initialModal = document.activeElement?.closest(modalSelector);
  const toastId = toast.loading(title);

  function sameView() {
    const current = useAppStore.getState();
    return origin.repositoryPath === current.repositoryPath
      && origin.activeWorkspaceId === current.activeWorkspaceId
      && origin.activeTaskId === current.activeTaskId
      && origin.activeAppSurface === current.activeAppSurface
      && origin.activeSurface === current.activeSurface;
  }

  return {
    progress(title: string, description?: string) {
      toast.update(toastId, { title, description: description ?? "" });
    },
    finish() {
      toast.dismiss(toastId);
    },
    success(title: string, description?: string) {
      toast.update(toastId, { title, description: description ?? "", tone: "success" });
    },
    attention(args: {
      title: string;
      description?: string;
      tone?: "error" | "warning" | "success";
      /** Returns false when this surface can no longer show the pinned result. */
      recover?: () => boolean;
    }) {
      toast.dismiss(toastId);
      const anotherModal = Array.from(document.querySelectorAll(modalSelector)).some((modal) => modal !== initialModal);
      if (sameView() && !anotherModal && args.recover?.()) return;
      toast[args.tone ?? "error"](args.title, {
        description: args.description,
        ...(args.recover ? {
          duration: 0,
          action: {
            label: i18n.t("common:labels.details"),
            onClick: (event) => {
              if (!args.recover?.()) event.preventDefault();
            },
          },
        } : {}),
      });
    },
  };
}
