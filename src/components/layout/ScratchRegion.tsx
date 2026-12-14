import * as stylex from "@stylexjs/stylex";
import { useRef, useState, type PointerEvent } from "react";
import { Button } from "@/components/aui/components/Button";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { Input, Textarea, toast } from "@/components/ui";
import { copyTextToClipboard } from "@/lib/clipboard";
import { useTranslation } from "@/i18n";
import { imageRegion, type Point } from "@/lib/review/image-region";

const styles = stylex.create({
  root: { display: "grid", gap: vars["--aui-space-8"], minWidth: 0 },
  toolbar: { display: "flex", flexWrap: "wrap", gap: vars["--aui-space-4"] },
  viewport: { overflow: "auto", maxHeight: "45vh" },
  canvas: { cursor: "crosshair", touchAction: "none", display: "block", width: "100%" },
  zoom: { width: "200%" },
  marker: { stroke: vars["--aui-color-accent"], fill: "none", strokeWidth: 3 },
  inputs: { display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: vars["--aui-space-4"] },
});

export function ScratchRegion({ src, path, width, height, close }: {
  src: string; path: string; width: number; height: number; close: () => void;
}) {
  const { t } = useTranslation(["workspace", "common"]);
  const [zoom, setZoom] = useState(false);
  const [note, setNote] = useState("");
  const start = useRef<Point | null>(null);
  const [region, setRegion] = useState({ x: 0, y: 0, width, height });
  const valid = region.x >= 0 && region.y >= 0 && region.width > 0 && region.height > 0 &&
    region.x + region.width <= width && region.y + region.height <= height;
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / rect.width * width, y: (event.clientY - rect.top) / rect.height * height };
  };
  const copy = async () => {
    try {
      await copyTextToClipboard(`${path} (${region.x}, ${region.y}, ${region.width} × ${region.height})\n${note.trim()}`);
      toast.success(t("workspaceScratchPanel.copiedRegion"));
    } catch { toast.error(t("workspaceScratchPanel.copyRegionError")); }
  };
  return <div className={sx(styles.root)}>
    <div className={sx(styles.toolbar)}>
      <Button size="sm" variant="quiet" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{t("workspaceScratchPanel.zoomRegion")}</Button>
      <Button size="sm" variant="quiet" onClick={close}>{t("common:actions.cancel")}</Button>
    </div>
    <div className={sx(styles.viewport)}>
      <svg className={sx(styles.canvas, zoom && styles.zoom)} viewBox={`0 0 ${width} ${height}`} role="img"
        aria-label={t("workspaceScratchPanel.regionHelp")}
        onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); start.current = point(event); }}
        onPointerMove={event => { if (start.current) setRegion(imageRegion(start.current, point(event), width, height)); }}
        onLostPointerCapture={() => { start.current = null; }}>
        <image href={src} width={width} height={height} />
        {valid && <rect {...region} vectorEffect="non-scaling-stroke" className={sx(styles.marker)} />}
      </svg>
    </div>
    <span>{t("workspaceScratchPanel.regionHelp")}</span>
    <div className={sx(styles.inputs)}>
      {(["x", "y", "width", "height"] as const).map(key => <label key={key}>
        {t(`workspaceScratchPanel.coordinate.${key}`)}
        <Input type="number" min={key === "width" || key === "height" ? 1 : 0} value={region[key]}
          onChange={event => setRegion({ ...region, [key]: Math.round(Number(event.target.value)) })} />
      </label>)}
    </div>
    <Textarea aria-label={t("workspaceScratchPanel.note")} placeholder={t("workspaceScratchPanel.note")}
      value={note} onChange={event => setNote(event.target.value)} />
    <Button size="sm" disabled={!valid || !note.trim()} onClick={() => void copy()}>{t("workspaceScratchPanel.copyRegion")}</Button>
  </div>;
}
