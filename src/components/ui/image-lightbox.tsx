import { useSyncExternalStore } from "react";
import { MAC_WINDOW_CONTROLS } from "@/lib/window-controls";
import { Lightbox, type LightboxProps } from "../aui/components/Lightbox";
import { i18n, useTranslation } from "@/i18n";
import { UI_LAYER_CLASS } from "@/lib/ui-layers";

function subscribeZoom(refresh: () => void) {
  return window.api?.window?.subscribeZoomChanges?.(refresh) ?? noop;
}
function noop() {}
function noSubscription() { return noop; }
function hostZoom() { return window.api?.lens?.getHostZoomFactor?.() ?? 1; }
function defaultZoom() { return 1; }

/** Cover the whole window but keep the title and actions clear of native controls. */
export function WindowLightbox(props: LightboxProps) {
  const mac = props.open && typeof window !== "undefined" && window.api?.platform === "darwin";
  const zoom = useSyncExternalStore(mac ? subscribeZoom : noSubscription, mac ? hostZoom : defaultZoom, defaultZoom);
  return <Lightbox {...props} protectedCorner={mac ? {
    width: Math.ceil(MAC_WINDOW_CONTROLS.width / zoom),
    height: Math.ceil(MAC_WINDOW_CONTROLS.height / zoom),
  } : undefined} />;
}

export function ImageLightbox(args: {
  open: boolean;
  imageSrc: string;
  alt: string;
  onClose: () => void;
  ariaLabel?: string;
  closeLabel?: string;
  imageTitle?: string;
}) {
  useTranslation();
  return (
    <WindowLightbox
      open={args.open}
      onOpenChange={(open) => {
        if (!open) args.onClose();
      }}
      media={{ src: args.imageSrc, alt: args.alt }}
      hasZoom
      title={args.ariaLabel ?? i18n.t("ui:imageLightbox.imageFullScreenPreview")}
      closeLabel={args.closeLabel ?? i18n.t("ui:imageLightbox.closePreview")}
      className={UI_LAYER_CLASS.lightbox}
      testId="image-lightbox"
    />
  );
}
