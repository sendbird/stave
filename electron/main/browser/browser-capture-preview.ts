import type { BrowserSessionState } from "./browser-manager";
import { lensCaptureLane } from "./browser-capture-lane";
import { acquireLensCapturePaint } from "./browser-capture-paint";
import { isCdpPageSleeping } from "./browser-cdp-controller";
import { captureRedactedLensSurface } from "./browser-screenshot-redaction";

/** A preview must neither overlap capture nor make a successful action fail. */
export async function captureLensPreview(
  session: BrowserSessionState,
): Promise<{ dataUrl: string; redactions: number } | undefined> {
  const guest = session.webContents;
  if (
    guest.isDestroyed() ||
    guest.isLoadingMainFrame() ||
    lensCaptureLane.isBusy(guest.id) ||
    isCdpPageSleeping(guest.id)
  )
    return;
  const documentId = session.documentId;
  return lensCaptureLane
    .run(
      guest.id,
      async (context) => {
        const release = await acquireLensCapturePaint(guest.id, context.signal);
        try {
          context.assertActive();
          if (guest.isDestroyed() || guest.isLoadingMainFrame() || session.documentId !== documentId) return;
          const { image, redactions } = await captureRedactedLensSurface(guest, () => {
            context.assertActive();
            if (guest.isDestroyed() || guest.isLoadingMainFrame() || session.documentId !== documentId) {
              throw new Error("Lens page changed during preview capture.");
            }
          });
          context.assertActive();
          if (
            guest.isDestroyed() ||
            image.isEmpty() ||
            session.documentId !== documentId
          )
            return;
          const preview = image
            .resize({ width: Math.min(640, image.getSize().width) })
            .toJPEG(60);
          if (preview.byteLength <= 256_000)
            return { dataUrl: `data:image/jpeg;base64,${preview.toString("base64")}`, redactions };
        } finally {
          release();
        }
      },
      { timeoutMs: 1500 },
    )
    .catch(() => undefined);
}
