import { useCallback, useEffect, useState } from "react";
import { toast } from "@/components/ui";
import { i18n } from "@/i18n";
import { matchesSession, mergeDownloadEntry } from "@/lib/lens/lens-log-format";
import type { LensDownloadEntry, LensDownloadEventPayload } from "@/lib/lens/lens.types";
import type { LensChromeCapture } from "./LensChrome";

export function useLensCapture({ workspaceId, lensSessionId, hasLensApi }: {
  workspaceId: string;
  lensSessionId: string;
  hasLensApi: boolean;
}): LensChromeCapture {
  const [downloads, setDownloads] = useState<LensDownloadEntry[]>([]);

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
    if (failed > 0) {
      const description = i18n.t("lens:lensSurfacePanel.savedSkipped", { value1: count, value2: failed });
      if (count === 0) {
        toast.error(i18n.t("lens:lensSurfacePanel.downloadFailed"), { description });
      } else {
        toast.warning(i18n.t("lens:lensSurfacePanel.someAssetsDownloaded"), { description });
      }
    } else if (count === 0) {
      toast.info(i18n.t("lens:lensSurfacePanel.noPageAssets"));
    } else {
      toast.success(i18n.t("lens:lensSurfacePanel.pageAssetsDownloaded"), {
        description: i18n.t("lens:lensSurfacePanel.assetSaved", { count }),
      });
    }
  }, [hasLensApi, lensSessionId, workspaceId]);

  const openDownloadInFinder = useCallback((savePath: string) => {
    void window.api?.shell?.showInFinder?.({ path: savePath });
  }, []);

  return { downloads, saveScreenshot, downloadPageAssets, openDownloadInFinder };
}
