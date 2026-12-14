import * as stylex from "@stylexjs/stylex";
import { useEffect, useId, useState } from "react";
import { ScrollText } from "lucide-react";
import { useNow } from "@/components/agent-runs/useAgentRun";
import { Button } from "@/components/aui/components/Button";
import { CappedViewport } from "@/components/aui/components/CappedViewport";
import { InlineDisclosureIcon } from "@/components/aui/components/inline-disclosure-icon";
import { StateMark } from "@/components/aui/components/StateMark";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { controlIconSizes } from "@/components/aui/recipes/control-metrics";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { inlineDisclosure } from "@/components/aui/recipes/inline-disclosure";
import { sx } from "@/components/aui/utils/stylex";
import { useTranslation } from "@/i18n";
import { formatDateTime, formatElapsed } from "@/i18n/format";
import {
  canStopBackgroundTask,
  type BackgroundLogTail,
  type BackgroundTaskEvent,
  type BackgroundTaskRequest,
} from "@/lib/providers/background-tasks";
import { getProviderLabel } from "@/lib/providers/model-catalog";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { useAppStore } from "@/store/app.store";

const EMPTY: readonly BackgroundTaskEvent[] = [];

/** A background command's status as a work state, drawn with the shared mark. */
const BACKGROUND_WORK_STATE = {
  running: "working",
  paused: "paused",
  completed: "ready",
  failed: "failed",
  stopped: "stopped",
  unknown: "unknown",
} as const satisfies Record<BackgroundTaskEvent["status"], WorkState>;

export function BackgroundTasksSection({ workspaceId, taskId }: { workspaceId: string; taskId: string }) {
  const { liveTurnId, turnId, rows } = useTaskBackground(taskId);
  return <BackgroundTaskList workspaceId={workspaceId} taskId={taskId} liveTurnId={liveTurnId} turnId={turnId} rows={rows} />;
}

export function useTaskBackground(taskId: string) {
  const liveTurnId = useAppStore((state) => state.activeTurnIdsByTask[taskId]);
  const turnId = useAppStore((state) => state.activeTurnIdsByTask[taskId] ?? state.retainedTurnActivityByTask[taskId]?.snapshot.turnId);
  const rows = useAppStore((state) => {
    const activeTurnId = state.activeTurnIdsByTask[taskId];
    if (!activeTurnId) return state.retainedTurnActivityByTask[taskId]?.snapshot.backgroundTasks ?? EMPTY;
    const snapshot = state.providerTurnActivityByTask[taskId];
    return snapshot?.turnId === activeTurnId ? snapshot.backgroundTasks ?? EMPTY : EMPTY;
  });
  return { liveTurnId, turnId, rows };
}

export function BackgroundTaskList({ workspaceId, taskId, liveTurnId, turnId, rows, readOnly }: {
  workspaceId: string; taskId: string; liveTurnId?: string | null; turnId?: string | null;
  rows: readonly BackgroundTaskEvent[]; readOnly?: boolean;
}) {
  const { t } = useTranslation("session");
  const now = useNow(Boolean(liveTurnId && rows.some((row) => row.endedAt === undefined)), 1000);

  if (!turnId || rows.length === 0) {
    return <p className={sx(styles.empty)}>{t("backgroundTasks.empty")}</p>;
  }

  return (
    <ul className={sx(styles.list)}>
      {rows.toReversed().map((row) => (
        <BackgroundTaskRow key={row.id} row={row} live={liveTurnId === turnId}
          workspaceId={workspaceId} taskId={taskId} turnId={turnId} now={now} readOnly={readOnly} />
      ))}
    </ul>
  );
}

function BackgroundTaskRow({ row, live, workspaceId, taskId, turnId, now, readOnly }: {
  row: BackgroundTaskEvent;
  live: boolean;
  workspaceId: string;
  taskId: string;
  turnId: string;
  now: number;
  readOnly?: boolean;
}) {
  const { t } = useTranslation("session");
  const request = window.api?.provider?.backgroundTask;
  const logId = useId();
  const [tailOpen, setTailOpen] = useState(false);
  const [lastOutput, setLastOutput] = useState<BackgroundLogTail>();
  const [stopState, setStopState] = useState<"idle" | "pending" | "failed">("idle");
  const { id } = row;
  const follow = live && row.hasOutput && row.endedAt === undefined && tailOpen;

  useEffect(() => {
    if (!follow || !request) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      if (document.visibilityState === "visible") {
        const result = await request({ operation: "read", workspaceId, taskId, turnId, id }).catch(() => null);
        if (!disposed && result?.ok && result.output) {
          const output = result.output;
          setLastOutput((previous) => previous?.text === output.text && previous.truncated === output.truncated ? previous : output);
        }
      }
      if (!disposed) timer = setTimeout(() => { void read(); }, 1000);
    };
    void read();
    return () => { disposed = true; clearTimeout(timer); };
  }, [follow, request, id, workspaceId, taskId, turnId]);

  async function stop() {
    if (!request || !canStopBackgroundTask(row, live) || stopState === "pending") return;
    setStopState("pending");
    const input: BackgroundTaskRequest = { operation: "stop", workspaceId, taskId, turnId, id };
    const outcome = await request(input).catch(() => null);
    if (!outcome?.ok) setStopState("failed");
  }

  const output = row.finalOutput ?? lastOutput;

  return (
    <li className={sx(styles.row)} data-testid="background-task-row">
      <p className={sx(styles.description)}>{row.description || t("backgroundTasks.untitled")}</p>
      <p className={sx(styles.note, styles.facts)}>
        <StateMark state={BACKGROUND_WORK_STATE[row.status]} size="xs" showLabel label={t(`backgroundTasks.status.${row.status}`)} />
        <span aria-hidden className={sx(styles.separator)}>·</span>
        <span>
          {t("backgroundTasks.sourceLine", {
            provider: getProviderLabel({ providerId: row.providerId }),
            confidence: t(`backgroundTasks.confidence.${row.confidence}`),
          })}
        </span>
      </p>
      <p className={sx(styles.note)}>
        {t("backgroundTasks.timing", {
          time: formatDateTime(row.startedAt),
          elapsed: formatElapsed(row.startedAt, row.endedAt ?? now),
        })}
      </p>
      {!readOnly && request && canStopBackgroundTask(row, live) ? (
        <div>
          <Button size="xs" variant="quiet" tone="danger" disabled={stopState === "pending"} onClick={() => { void stop(); }}>
            {t(stopState === "pending" ? "backgroundTasks.stopping" : "backgroundTasks.stop")}
          </Button>
          {stopState === "failed" ? <p role="alert" className={sx(styles.note)}>{t("backgroundTasks.stopFailed")}</p> : null}
        </div>
      ) : null}
      {output || (live && row.hasOutput && row.endedAt === undefined) ? (
        <div className={sx(inlineDisclosure.root)}>
          <Button
            layout="host"
            type="button"
            xstyle={[inlineDisclosure.trigger, inlineDisclosure.triggerIntrinsic, tailOpen && inlineDisclosure.triggerOpen, focusRing.ringInset, styles.logTrigger]}
            aria-expanded={tailOpen}
            aria-controls={logId}
            onClick={() => setTailOpen((open) => !open)}
          >
            <InlineDisclosureIcon open={tailOpen}><ScrollText aria-hidden size={controlIconSizes.sm} /></InlineDisclosureIcon>
            {t("backgroundTasks.log")}
          </Button>
          <div id={logId} hidden={!tailOpen} className={sx(inlineDisclosure.panel)}>
            {!tailOpen ? null : output?.text ? (
              <div className={sx(inlineDisclosure.body)}>
                {output.truncated ? <p className={sx(styles.note)}>{t("backgroundTasks.truncated")}</p> : null}
                {/* Follows the end while the command still writes, until the reader scrolls up. */}
                <CappedViewport label={t("backgroundTasks.log")} live={follow} tabIndex={0} xstyle={[focusRing.ring, styles.logViewport]}>
                  <pre className={sx(styles.log)}>{output.text}</pre>
                </CappedViewport>
              </div>
            ) : <p className={sx(inlineDisclosure.body, styles.note)}>{t("backgroundTasks.noOutput")}</p>}
          </div>
        </div>
      ) : null}
    </li>
  );
}

const styles = stylex.create({
  list: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"], margin: 0, padding: 0, listStyle: "none" },
  row: { display: "flex", flexDirection: "column", gap: vars["--aui-space-4"], minWidth: 0 },
  description: {
    margin: 0,
    color: vars["--aui-color-text"],
    fontSize: vars["--aui-font-size-body"],
    fontWeight: vars["--aui-font-weight-medium"],
    overflowWrap: "anywhere",
  },
  note: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-row"], overflowWrap: "anywhere" },
  // The panel's empty notes are body size, like every other Task panel tab's.
  empty: {
    margin: 0,
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
  },
  facts: { alignItems: "center", columnGap: vars["--aui-space-4"], display: "flex", flexWrap: "wrap" },
  separator: { color: vars["--aui-color-text-faint"] },
  // Keep the disclosure aligned with the small Stop action.
  logTrigger: { fontSize: vars["--aui-font-size-row"] },
  logViewport: {
    // The live viewport owns following. Removing Stop when the task ends
    // must not let browser scroll anchoring move the reader's line.
    overflowAnchor: "none",
  },
  log: {
    color: vars["--aui-color-text"],
    fontFamily: vars["--aui-font-mono"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-normal"],
    margin: 0,
    minInlineSize: 0,
    overflowWrap: "anywhere",
    whiteSpace: "pre-wrap",
  },
});
