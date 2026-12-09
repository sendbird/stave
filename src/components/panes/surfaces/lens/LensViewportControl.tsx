import * as stylex from "@stylexjs/stylex";
import { ChevronDown, Maximize, Monitor, RotateCw, Smartphone, Tablet } from "lucide-react";
import { useState } from "react";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import {
  Button,
  Input,
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { useTranslation } from "@/i18n";
import { formatNumber } from "@/i18n/format";
import {
  LENS_VIEWPORT_MAX,
  LENS_VIEWPORT_MIN,
  LensViewportDimensionSchema,
  type LensViewportSize,
} from "@/lib/lens/lens-viewport";
import { chromeStyles } from "./lens-chrome.styles";

const phone = { width: 390, height: 844 };
const presets = [
  { label: "lensChrome.viewportFit", icon: Maximize, size: "fit" },
  { label: "lensChrome.viewportPhone", icon: Smartphone, size: phone },
  { label: "lensChrome.viewportTablet", icon: Tablet, size: { width: 820, height: 1180 } },
  { label: "lensChrome.viewportDesktop", icon: Monitor, size: { width: 1280, height: 800 } },
] as const;

export function LensViewportControl({
  size,
  setSize,
  compact,
  disabled,
  tooltip,
  onOpenChange,
}: {
  size: LensViewportSize;
  setSize: (value: LensViewportSize) => void;
  compact: boolean;
  disabled: boolean;
  tooltip: string;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation("lens");
  const [open, setOpen] = useState(false);
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [invalid, setInvalid] = useState<{ width: boolean; height: boolean } | null>(null);
  const formatPixels = (value: number) => formatNumber(value, { useGrouping: false });
  const label = (value: LensViewportSize) => {
    if (value === "fit") return t("lensChrome.viewportFit");
    const width = formatPixels(value.width);
    return value.height === undefined
      ? t("lensChrome.viewportPixels", { width })
      : t("lensChrome.viewportDimensions", { width, height: formatPixels(value.height) });
  };

  function changeOpen(next: boolean) {
    if (next) {
      const current = size === "fit" ? phone : size;
      setWidth(String(current.width));
      setHeight(String(current.height ?? phone.height));
      setInvalid(null);
    }
    setOpen(next);
    onOpenChange(next);
  }

  function apply(next: LensViewportSize) {
    changeOpen(false);
    setSize(next);
  }

  function applyDimensions(rotate: boolean) {
    const parsedWidth = LensViewportDimensionSchema.safeParse(Number(width));
    const parsedHeight = LensViewportDimensionSchema.safeParse(Number(height));
    if (!parsedWidth.success || !parsedHeight.success) {
      setInvalid({ width: !parsedWidth.success, height: !parsedHeight.success });
      return;
    }
    apply(rotate
      ? { width: parsedHeight.data, height: parsedWidth.data }
      : { width: parsedWidth.data, height: parsedHeight.data });
  }

  const accessibleLabel = t("lensChrome.viewportWidthControl", { width: label(size) });
  return (
    <Popover open={open} onOpenChange={changeOpen}>
      <Tooltip>
        <TooltipTrigger render={<span className={sx(styles.trigger, compact && styles.compactTrigger)} />}>
          <PopoverTrigger
            render={
              <Button
                type="button"
                size={compact ? "icon-sm" : "sm"}
                variant="ghost"
                xstyle={size === "fit" ? chromeStyles.toolInactive : chromeStyles.toolActive}
                disabled={disabled}
                aria-label={accessibleLabel}
                data-testid="lens-viewport-width"
              />
            }
          >
            <Smartphone aria-hidden className={sx(chromeStyles.toolIcon)} />
            {compact ? null : (
              <>
                {label(size)}
                <ChevronDown aria-hidden className={sx(chromeStyles.compactIcon)} />
              </>
            )}
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{disabled ? tooltip : accessibleLabel}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" xstyle={styles.content}>
        <PopoverTitle>{t("lensChrome.viewportSize")}</PopoverTitle>
        <div className={sx(styles.presets)}>
          {presets.map((preset) => {
            const Icon = preset.icon;
            const active = preset.size === "fit" || size === "fit"
              ? preset.size === size
              : preset.size.width === size.width && preset.size.height === size.height;
            return (
              <Button
                key={preset.label}
                variant="ghost"
                size="sm"
                xstyle={[styles.preset, active && chromeStyles.modeTabActive]}
                aria-pressed={active}
                onClick={() => apply(preset.size)}
              >
                <Icon aria-hidden className={sx(chromeStyles.toolIcon)} />
                {t(preset.label)}
                {preset.size === "fit" ? null : <span className={sx(styles.dimensions)}>{label(preset.size)}</span>}
              </Button>
            );
          })}
        </div>
        <form
          className={sx(styles.form)}
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            applyDimensions(false);
          }}
        >
          <div className={sx(styles.fields)}>
            <label className={sx(styles.field)}>
              {t("lensChrome.viewportWidth")}
              <Input
                type="number"
                inputMode="numeric"
                min={LENS_VIEWPORT_MIN}
                max={LENS_VIEWPORT_MAX}
                value={width}
                aria-invalid={invalid?.width}
                onChange={(event) => { setWidth(event.target.value); setInvalid(null); }}
              />
            </label>
            <label className={sx(styles.field)}>
              {t("lensChrome.viewportHeight")}
              <Input
                type="number"
                inputMode="numeric"
                min={LENS_VIEWPORT_MIN}
                max={LENS_VIEWPORT_MAX}
                value={height}
                aria-invalid={invalid?.height}
                onChange={(event) => { setHeight(event.target.value); setInvalid(null); }}
              />
            </label>
          </div>
          {invalid ? (
            <p role="alert" className={sx(styles.error)}>
              {t("lensChrome.viewportRange", { min: LENS_VIEWPORT_MIN, max: LENS_VIEWPORT_MAX })}
            </p>
          ) : null}
          <div className={sx(styles.actions)}>
            <Button size="sm" type="button" variant="ghost" onClick={() => applyDimensions(true)}>
              <RotateCw aria-hidden className={sx(chromeStyles.toolIcon)} />
              {t("lensChrome.viewportRotate")}
            </Button>
            <Button size="sm" type="submit">{t("lensChrome.viewportApply")}</Button>
          </div>
        </form>
      </PopoverContent>
    </Popover>
  );
}

const styles = stylex.create({
  trigger: { display: "inline-flex", flexShrink: 0 },
  compactTrigger: { marginInlineStart: "auto" },
  content: { width: "17rem", maxWidth: "var(--available-width)" },
  presets: { display: "grid", gap: vars["--aui-space-2"] },
  preset: { width: "100%", justifyContent: "flex-start", minWidth: 0 },
  dimensions: {
    marginInlineStart: "auto",
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
    fontVariantNumeric: "tabular-nums",
  },
  form: {
    display: "grid",
    gap: vars["--aui-space-8"],
    paddingBlockStart: vars["--aui-space-8"],
    borderTopWidth: vars["--aui-border-width-hairline"],
    borderTopStyle: "solid",
    borderTopColor: vars["--aui-color-border-subtle"],
  },
  fields: { display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: vars["--aui-space-8"] },
  field: { display: "grid", gap: vars["--aui-space-4"], fontSize: vars["--aui-font-size-caption"] },
  error: { margin: 0, fontSize: vars["--aui-font-size-caption"], color: vars["--aui-color-danger"] },
  actions: { display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: vars["--aui-space-4"] },
});
