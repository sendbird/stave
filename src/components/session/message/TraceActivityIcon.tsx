import { controlIconSizes } from "@/components/aui/recipes/control-metrics";
import * as stylex from "@stylexjs/stylex";
import { CircleDashed, Globe, ListChecks, Users } from "lucide-react";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx } from "@/components/aui/utils/stylex";
import type { TraceSignal } from "./trace-activity";

// One short gesture per two-second cycle. The stationary interval keeps the
// destination legible during long tools. No timers or token-driven restarts.
const sweep = stylex.keyframes({
  "0%, 48%, 100%": { opacity: 0.39 },
  "22%": { opacity: 1 },
});
const scan = stylex.keyframes({
  "0%, 18%, 100%": { transform: "none" },
  "5%": { transform: "translate(-1px, 1px)" },
  "11%": { transform: "translate(1px, -1px)" },
});
const line = stylex.keyframes({
  "0%, 17%, 100%": { opacity: 1 },
  "6%": { opacity: 0.28 },
});
const styles = stylex.create({
  icon: { color: vars["--aui-color-text"] },
  repeat: {
    animationDuration: vars["--aui-motion-duration-loop-slow"],
    animationIterationCount: "infinite",
    animationTimingFunction: "ease-in-out",
  },
  sweep: { animationName: { default: sweep, "@media (prefers-reduced-motion: reduce)": "none" } },
  scan: { animationName: { default: scan, "@media (prefers-reduced-motion: reduce)": "none" } },
  line: { animationName: { default: line, "@media (prefers-reduced-motion: reduce)": "none" } },
  next: { animationDelay: "90ms" },
  first: { animationDelay: "-1835ms" },
  second: { animationDelay: "-1670ms" },
  third: { animationDelay: "-1505ms" },
  fourth: { animationDelay: "-1340ms" },
});
const bars = [undefined, styles.first, styles.second, styles.third, styles.fourth];

export function TraceActivityIcon({ kind = "reasoning" }: { kind?: TraceSignal["kind"] }) {
  const props = { "aria-hidden": true, width: controlIconSizes.md, height: controlIconSizes.md, className: sx(styles.icon), "data-stage": kind } as const;
  if (kind === "reasoning") {
    return (
      <svg {...props} viewBox="0 0 16 16" fill="currentColor">
        {[6, 10, 16, 10, 6].map((width, index) => (
          <rect key={index} x={(16 - width) / 2} y={1 + index * 3} width={width} height="2" rx="1"
            fillOpacity={index === 2 ? 1 : 0.82} className={sx(styles.repeat, styles.sweep, bars[index])} />
        ))}
      </svg>
    );
  }
  if (kind !== "search" && kind !== "read" && kind !== "edit" && kind !== "command") {
    const Icon = kind === "web" ? Globe : kind === "todo" ? ListChecks :
      kind === "subagent" || kind === "agent" ? Users : CircleDashed;
    // These stages show a description or plan title, so the glyph carries the live cue.
    const pulse = kind === "subagent" || kind === "todo";
    return <Icon {...props} className={sx(styles.icon, pulse && styles.repeat, pulse && styles.line)} size={controlIconSizes.md} />;
  }
  return (
    <svg {...props} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
      {kind === "search" ? (
        <g className={sx(styles.repeat, styles.scan)}>
          <circle cx="6.6" cy="6.6" r="4.7" />
          <path d="M10 10l3.6 3.6" />
        </g>
      ) : kind === "command" ? (
        <>
          <path d="M2 4l4 4-4 4" />
          <path d="M8 12h6" className={sx(styles.repeat, styles.line)} />
        </>
      ) : (
        <>
          <path d={kind === "read" ? "M13 5v9H3V2h7l3 3h-3V2" : "M6 14H3V2h7l3 3h-3V2"} />
          {kind === "read" ? (
            <>
              <path d="M5.5 8h5" className={sx(styles.repeat, styles.line)} />
              <path d="M5.5 11h5" className={sx(styles.repeat, styles.line, styles.next)} />
            </>
          ) : (
            <path d="M8 13l.6-2.5 4-4 1.9 1.9-4 4Z" className={sx(styles.repeat, styles.scan)} />
          )}
        </>
      )}
    </svg>
  );
}
