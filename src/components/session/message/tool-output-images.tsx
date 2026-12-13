import { createContext, useContext, useEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { i18n, useTranslation } from "@/i18n";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { GalleryMessage, MediaGroup, useLaunchMedia, type GalleryItem } from "@/components/ai-elements/conversation-media";
import { toolImage } from "./task-media";
import type { ReplyToolImage, ToolOutputImage } from "@/lib/tool-images/tool-images";

type Loaded = { status: "loading" } | { status: "ready"; src: string } | { status: "missing" };

/** Reads a stored image once; an inline one is already a data URL. */
function useToolImageSource(image: ToolOutputImage): Loaded {
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const imageId = image.kind === "stored" ? image.imageId : null;
  useEffect(() => {
    if (!imageId) return;
    const read = typeof window === "undefined" ? undefined : window.api?.toolImages?.read;
    if (!read) {
      setLoaded({ status: "missing" });
      return;
    }
    let cancelled = false;
    void read({ imageId })
      .then((result) => {
        if (!cancelled) setLoaded(result.ok ? { status: "ready", src: result.dataUrl } : { status: "missing" });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ status: "missing" });
      });
    return () => {
      cancelled = true;
    };
  }, [imageId]);
  return image.kind === "inline" ? { status: "ready", src: image.dataUrl } : loaded;
}

/**
 * The reply's number for the first image of each tool call, so a tool step
 * labels its screenshot the way the reply refers to it ("Image 2").
 */
export const ReplyImageNumbersContext = createContext<ReadonlyMap<string, number> | null>(null);

export function useReplyImageNumber(toolUseId: string | undefined): number | undefined {
  const numbers = useContext(ReplyImageNumbersContext);
  return toolUseId ? numbers?.get(toolUseId) : undefined;
}

function ToolImageThumbnail(props: { image: ToolOutputImage; number: number; compact?: boolean; collect: () => GalleryItem[] }) {
  useTranslation();
  const loaded = useToolImageSource(props.image);
  const launch = useLaunchMedia();
  const messageId = useContext(GalleryMessage);
  const label = i18n.t("session:toolOutputImages.label", { index: props.number });

  if (loaded.status !== "ready") {
    return (
      <span className={sx(styles.placeholder)}>
        {loaded.status === "loading"
          ? i18n.t("session:toolOutputImages.loading")
          : i18n.t("session:toolOutputImages.missing")}
      </span>
    );
  }
  return (
    <figure className={sx(styles.figure)}>
      <AuiButton
        layout="host"
        type="button"
        xstyle={styles.thumbButton}
        aria-label={i18n.t("session:toolOutputImages.open", { label })}
        title={i18n.t("session:toolOutputImages.open", { label })}
        onClick={() => launch?.({ ...toolImage(messageId, props.image, props.number), src: loaded.src }, props.collect)}
      >
        <img
          src={loaded.src}
          alt={label}
          className={sx(styles.thumb, props.compact && styles.thumbCompact)}
        />
      </AuiButton>
      {props.compact ? (
        <figcaption className={sx(styles.caption)}>{label}</figcaption>
      ) : null}
    </figure>
  );
}

/** The images a tool call returned, as thumbnails that open in a lightbox. */
export function ToolOutputImages(props: { images: readonly ToolOutputImage[]; firstNumber?: number }) {
  const first = props.firstNumber ?? 1;
  const strip = <ToolImageStrip images={props.images.map((image, index) => ({ image, number: first + index }))} />;
  // A nested tool may reuse the same image number as the parent reply.
  return props.firstNumber === undefined ? <GalleryMessage.Provider value="">{strip}</GalleryMessage.Provider> : strip;
}

export function ReplyToolImages(props: { images: readonly ReplyToolImage[] }) {
  return <ToolImageStrip images={props.images} compact />;
}

function ToolImageStrip({ images, compact }: { images: readonly ReplyToolImage[]; compact?: boolean }) {
  useTranslation();
  const messageId = useContext(GalleryMessage);
  if (!images.length) return null;
  const collect = () => images.map(({ image, number }) => toolImage(messageId, image, number));
  return (
    <MediaGroup collect={collect}>
      <div role={compact ? "group" : undefined}
        aria-label={compact ? i18n.t("session:toolOutputImages.attached", { count: images.length }) : undefined}
        className={sx(styles.grid)} data-testid={compact ? "reply-tool-images" : "tool-output-images"}>
        {images.map(({ image, number }) => (
          <ToolImageThumbnail key={image.kind === "stored" ? number + image.imageId : number}
            image={image} number={number} compact={compact} collect={collect} />
        ))}
      </div>
    </MediaGroup>
  );
}

const styles = stylex.create({
  grid: {
    display: "flex",
    flexWrap: "wrap",
    gap: vars["--aui-space-8"],
    minInlineSize: 0,
  },
  thumbButton: {
    backgroundColor: "transparent",
    borderColor: vars["--aui-color-border-subtle"],
    borderRadius: vars["--aui-radius-control"],
    borderStyle: "solid",
    borderWidth: vars["--aui-border-width-hairline"],
    cursor: "zoom-in",
    display: "block",
    overflow: "hidden",
    padding: 0,
  },
  figure: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-4"],
    margin: 0,
    minInlineSize: 0,
  },
  thumb: {
    display: "block",
    maxBlockSize: 200,
    maxInlineSize: "min(100%, 360px)",
    objectFit: "contain",
  },
  thumbCompact: {
    blockSize: 72,
    inlineSize: 112,
    maxInlineSize: "100%",
    objectFit: "cover",
    objectPosition: "top",
  },
  caption: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  placeholder: {
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
  },
});
