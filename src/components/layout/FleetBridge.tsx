import { Button as AuiButton } from "@/components/aui/components/Button";
import { transition } from "@/components/aui/recipes/transition";
import { useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, CircleAlert, ListChecks } from "lucide-react";
import { useTranslation } from "@/i18n";
import { formatDuration, formatDateTime } from "@/i18n/format";
import { StateMark } from "@/components/aui/components/StateMark";
import { WORK_STATE } from "@/components/aui/components/state-vocabulary";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { sx } from "@/components/aui/utils/stylex";
import { Button, Input } from "@/components/ui";
import type { FleetAttentionItem } from "@/lib/fleet/attention-projection";
import { bridgePrMatches, bridgeRows, type BridgeFilter, type BridgeRow } from "@/lib/fleet/bridge-rows";
import { fleetSearchMatches, normalizeFleetSearchQuery } from "@/lib/fleet/card-task-rows";
import { FLEET_ATTENTION_KIND_LABEL } from "@/lib/fleet/fleet-vocabulary";
import { fleetTaskRowSearchText, type FleetTaskRow } from "@/lib/fleet/task-rows";
import { setResultMarkedReviewed } from "@/lib/reviews/result-review-client";
import { useResultReviews } from "@/lib/reviews/useResultReviews";
import { toast } from "@/lib/notifications/toast";
import { useAppStore } from "@/store/app.store";
import { useFleetAgentRunsStore } from "@/store/fleet-agent-runs-store";
import { AgentRunSignOffAction } from "./FleetAttentionInbox";
import { FleetOpenInTarsButton, FleetTarsDecisionConfirm } from "./FleetTarsRowActions";
import { createFleetControlDrafts, FleetTaskControlPanel, type FleetTaskControlTarget } from "./FleetTaskControlPanel";
import { bridge as styles } from "./fleet-bridge.styles";

interface Props {
  rows: readonly FleetTaskRow[];
  items: readonly FleetAttentionItem[];
  nowMs: number;
  checking: boolean;
  filter: BridgeFilter | null;
  setFilter: (filter: BridgeFilter | null) => void;
  onOpenTask: (target: FleetTaskControlTarget) => void;
  onOpenPr: (item: FleetAttentionItem) => void;
  children: ReactNode;
}

const filters = ["all", "attention", "progress", "results", "problems"] as const;
const cellLimit = 12;

function label(entry: BridgeRow) {
  const first = entry.requests[0] ?? entry.items.find((item) => item.kind !== "result-ready");
  return first ? FLEET_ATTENTION_KIND_LABEL[first.kind] : WORK_STATE[entry.state].label;
}

function Details({ entry, drafts, onOpenTask, onOpenPr, onClose }: Pick<Props, "onOpenTask" | "onOpenPr"> & {
  entry: BridgeRow;
  drafts: ReturnType<typeof createFleetControlDrafts>;
  onClose: () => void;
}) {
  const { t } = useTranslation(["fleet"]);
  const [saving, setSaving] = useState(false);
  const focusTask = useAppStore((state) => state.focusTaskAttention);
  const { row, requests, run, result } = entry;
  // Pin the clicked request. A new event must never swap the target under the pointer.
  const [pinned, setPinned] = useState(() => requests.find((r) => r.requestId));
  const expected = pinned?.requestId && (pinned.kind === "approval" || pinned.kind === "user-input")
    ? { kind: pinned.kind, requestId: pinned.requestId, messageId: pinned.messageId }
    : undefined;
  const review = async () => {
    if (!result || saving) return;
    setSaving(true);
    try {
      const { repositoryPath, workspaceId, taskId, turnId } = result;
      await setResultMarkedReviewed({ repositoryPath, workspaceId, taskId, turnId, markedReviewed: true });
    } catch {
      toast.error(t("fleet:fleetView.reviewWasNotSavedRetry"));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className={sx(styles.detail)} data-bridge-detail="">
      <div className={sx(styles.content)}>
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          <ArrowLeft aria-hidden />{t("fleet:bridge.back")}
        </Button>
        {row.repositoryName} · {row.workspaceBranch || row.workspaceName}
        {run && <span title={run.agentRun.id}>{t("fleet:bridge.run", { id: run.agentRun.id.slice(-8) })}</span>}
      </div>
      {entry.items.map((item) => item.source === "result" ? null : (
        <div className={sx(styles.content)} key={item.id}>
          <strong>{FLEET_ATTENTION_KIND_LABEL[item.kind]}</strong>
          {item.detail}
          {item.agentRunStage && <Button size="sm" variant="outline" onClick={() => void focusTask({
            repositoryPath: row.repositoryPath, workspaceId: row.workspaceId, taskId: row.task.id,
            target: { kind: "stage", stage: item.agentRunStage! },
          })}>{t("fleet:fleetTaskControlPanel.openTask")}</Button>}
          {item.prUrl && <Button size="sm" variant="outline" onClick={() => onOpenPr(item)}>{t("fleet:fleetAttentionInbox.openPr")}</Button>}
          {item.kind === "agent-run-sign-off" && item.agentRunStage && (
            <AgentRunSignOffAction item={item} agentRunStage={item.agentRunStage} disabled={false} />
          )}
          {item.source === "tars" && <>
            <FleetTarsDecisionConfirm item={item} disabled={false} />
            <FleetOpenInTarsButton item={item} disabled={false} />
          </>}
          {item.requestId && (item.kind === "approval" || item.kind === "user-input") && pinned?.id !== item.id && (
            <Button size="sm" variant="outline" onClick={() => setPinned(item)}>{t("fleet:bridge.show")}</Button>
          )}
        </div>
      ))}
      {result && !result.markedReviewedAt && (
        <div className={sx(styles.content)}>
          <strong>{t("fleet:bridge.results")}</strong>
          {formatDateTime(result.createdAt)}
          <p className={sx(styles.summary)}>{result.summary}</p>
          <Button size="sm" variant="ghost" onClick={() => void focusTask({
            repositoryPath: result.repositoryPath, workspaceId: result.workspaceId,
            taskId: result.taskId, target: { kind: "turn", turnId: result.turnId },
          })}>{t("fleet:fleetTaskControlPanel.openTask")}</Button>
          <Button size="sm" variant="outline" disabled={saving} onClick={() => void review()}>
            <ListChecks aria-hidden />{t("fleet:bridge.review")}
          </Button>
        </div>
      )}
      <FleetTaskControlPanel
        key={pinned?.id}
        drafts={drafts}
        target={{
          repositoryPath: row.repositoryPath, workspaceId: row.workspaceId,
          taskId: row.task.id, taskTitle: row.task.title, turnId: pinned?.turnId ?? row.activeTurnId,
        }}
        expectedInteraction={expected}
        onOpenTask={onOpenTask}
        onClose={onClose}
      />
    </div>
  );
}

export function FleetBridge(props: Props) {
  const { t } = useTranslation(["fleet"]);
  const { filter, rows, items, setFilter } = props;
  const [drafts] = useState(createFleetControlDrafts);
  const [selection, select] = useState<{ key: string; index: number } | null>(null);
  const [query, search] = useState("");
  const triggers = useRef<HTMLDivElement>(null);
  const runs = useFleetAgentRunsStore((s) => s.details);
  const pauses = useAppStore((s) => s.usageLimitPauseByTask);
  // A read mark can be set by dwell. Results use the separate, explicit review decision.
  const workspaceIds = useMemo(() => [...new Set(rows.map((row) => row.workspaceId))].sort(), [rows]);
  const reviews = useResultReviews({ workspaceIds, latestPerTask: true, includeEvidence: false, limit: 200 });
  const entries = useMemo(() => bridgeRows({ rows, items, runs, pauses, results: reviews.page.results }),
    [rows, items, runs, pauses, reviews.page.results]);
  const checking = props.checking || !reviews.loaded || Boolean(reviews.error);
  const selected = entries.find(({ row }) => row.key === selection?.key);
  const activate = (next: BridgeFilter | null, entry?: BridgeRow) => {
    search("");
    select(entry ? { key: entry.row.key, index: entries.indexOf(entry) } : null);
    setFilter(next);
  };
  const back = () => {
    select(null);
    requestAnimationFrame(() => {
      const trigger = selection && document.getElementById("bridge-" + selection.key);
      (trigger ?? triggers.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]'))?.focus();
    });
  };
  const normalized = normalizeFleetSearchQuery(query);
  const shown = filter ? entries.filter((entry) => (filter === "all" || entry[filter]) &&
    fleetSearchMatches(fleetTaskRowSearchText(entry.row), normalized)) : [];
  if (selected && selection && filter) {
    const index = shown.indexOf(selected);
    if (index !== -1) shown.splice(index, 1);
    // Keep a selected conversation in place until the reader closes it, even after answering.
    shown.splice(selection.index, 0, selected);
  }
  const linkedPrs = new Set(entries.flatMap((entry) => entry.items.filter((item) => item.source === "pr")));
  const unlinked = items.filter((item) => item.source === "pr" && !linkedPrs.has(item));
  const shownPrs = filter ? unlinked.filter((item) => bridgePrMatches(item, filter, normalized)) : [];
  return <>
    <div className={sx(styles.root, filter && styles.open)} data-bridge="" onKeyDown={(event) => {
      if (!filter || event.defaultPrevented || event.key !== "Escape") return;
      event.preventDefault();
      if (selected) back();
      else if (query) search("");
      else activate(null);
    }}>
      <div className={sx(styles.bar)} ref={triggers} role="group" aria-label={t("fleet:bridge.label")}>
        {filter && <Button variant="ghost" size="sm" xstyle={styles.action} onClick={() => activate(null)}>
          <ArrowLeft aria-hidden />{t("fleet:bridge.board")}
        </Button>}
        {filters.map((name) => {
          const count = name === "all" ? entries.length : entries.filter((entry) => entry[name]).length;
          const prCount = unlinked.filter((item) => bridgePrMatches(item, name, "")).length;
          if (name === "problems" && !count && !prCount && filter !== name) return null;
          return <Button key={name} size="sm" xstyle={styles.action} data-bridge-filter={name}
            variant={name === filter ? "secondary" : "ghost"} aria-pressed={name === filter}
            onClick={() => activate(name)}>
            {name === "problems" && <CircleAlert aria-hidden />}
            {!checking && prCount > 0
              ? t("fleet:bridge.withPrs", { label: t(`fleet:bridge.${name}`), conversations: count, count: prCount })
              : <>{t(`fleet:bridge.${name}`)} {checking ? "…" : count}</>}
          </Button>;
        })}
        {checking ? <span role="status">{t("fleet:bridge.checking")}</span> :
          entries.length <= cellLimit && <div className={sx(styles.cells)}>
            {entries.map((entry) => {
              const title = [entry.row.task.title, entry.row.workspaceName, label(entry)].join(" · ");
              return <AuiButton layout="host" key={entry.row.key} xstyle={[styles.cell, focusRing.ringInset, transition.colors]}
                type="button" title={title} aria-label={title} onClick={() => activate("all", entry)}>
                <StateMark state={entry.state} motion="still" />
              </AuiButton>;
            })}
          </div>}
      </div>
      {filter && <div className={sx(styles.split)}>
        <div className={sx(styles.list, selected && styles.hideSmall)}>
          <div className={sx(styles.search)}>
            <Input value={query} onChange={(e) => search(e.target.value)}
              aria-label={t("fleet:fleetView.searchWorkspacesBranchesOrTasks")}
              placeholder={t("fleet:fleetView.findWorkspaceBranchOrTask")} />
          </div>
          {reviews.error && <Button size="sm" onClick={reviews.refresh}>{t("fleet:fleetView.retryResultReviews")}</Button>}
          {reviews.page.hasMore && <p className={sx(styles.content)}>{t("fleet:bridge.limit")}</p>}
          {!shown.length && !shownPrs.length && !checking && <p className={sx(styles.content)}>{t("fleet:bridge.empty")}</p>}
          {shown.map((entry, index) => {
            const { row, requests, waitingSince } = entry;
            const age = waitingSince && props.nowMs - Date.parse(waitingSince);
            return <AuiButton layout="host" type="button" data-bridge-row="" id={"bridge-" + row.key} key={row.key} aria-pressed={entry === selected}
              xstyle={[styles.row, entry === selected && styles.selected, focusRing.ringInset, transition.colors]}
              onClick={() => select({ key: row.key, index })}>
              <StateMark state={entry.state} motion="still" />
              <span className={sx(styles.title)}>{row.task.title || t("fleet:fleetWorkspaceCard.untitledTask")}</span>
              <span>{requests.length > 1 ? t("fleet:bridge.requests", { count: requests.length }) : label(entry)}</span>
              <span className={sx(styles.meta)}>{row.repositoryName} · {row.workspaceBranch || row.workspaceName}
                {typeof age === "number" && age > 0 && " · " + t("fleet:taskActivity.waiting", { duration: formatDuration(age) })}
                {entry.results && entry.state !== "ready" && " · " + t("fleet:bridge.results")}
              </span>
            </AuiButton>;
          })}
          {shownPrs.length > 0 && <div className={sx(styles.content)}>
            {t("fleet:bridge.pullRequests", { count: shownPrs.length })}
            {shownPrs.map((item) => <Button key={item.id} variant="outline" size="sm" onClick={() => props.onOpenPr(item)}>
              {item.workspaceName} · {FLEET_ATTENTION_KIND_LABEL[item.kind]}
            </Button>)}
          </div>}
        </div>
        {selected ? <Details key={selected.row.key} entry={selected} drafts={drafts} onOpenTask={props.onOpenTask}
          onOpenPr={props.onOpenPr} onClose={back} /> :
          shown.length > 0 && <p className={sx(styles.content, styles.hideSmall)}>{t("fleet:bridge.pick")}</p>}
      </div>}
    </div>
    {!filter && props.children}
  </>;
}
