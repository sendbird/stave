import { setTaskReadStates } from "@/lib/task-read-state-client";
import { TASK_READ_BATCH_LIMIT } from "@/lib/task-read-state";
import { useEffect, useRef, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { X } from "lucide-react";
import { useTranslation } from "@/i18n";
import { Button } from "@/components/aui/components/Button";
import { DropdownMenu, type DropdownMenuItem } from "@/components/aui/components/DropdownMenu";
import { Toolbar, ToolbarButtonGroup, ToolbarDivider } from "@/components/aui/components/Toolbar";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { ConfirmDialog } from "./ConfirmDialog";
import { BridgeSelectionStatus } from "./BridgeSelection";
import { useBridgeSelectionStore, type BridgeSelectionTarget } from "@/store/bridge-selection-store";
import { useBridgeBulkActions } from "./useBridgeBulkActions";
import { planBridgeAttentionSnooze, planBridgeOutcomeTaskRead, planBridgeOutcomeReview, countBridgeBulkPlan } from "@/lib/bridge/attention-bulk";
import { useBridgeAttention } from "@/store/bridge-attention-store";
import { useAppStore } from "@/store/app.store";
import { runBridgeControl } from "@/lib/bridge/bulk-control";
import { planBridgeControl, type BridgeControlOperation, type BridgeControlFacts } from "@/lib/bridge/control-plan";
import { archiveBridgeTask, bridgeArchiveVersion, ensureBridgeWorkspace } from "@/lib/bridge/archive-client";
import { deleteBridgeTask } from "@/lib/bridge/task-control-client";
import { stopBridgeItem } from "@/lib/bridge/stop-control";
import { offerUndoToast } from "@/lib/notifications/pending-undo";
import { toast } from "@/lib/notifications/toast";
import type { BridgeTaskRow } from "@/lib/bridge/task-rows";
import { isBridgeAnswerNeed } from "@/lib/bridge/task-rows";
import { isActiveAgentRunState } from "@/lib/agent-runs/domain";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { findActiveTaskRun, tarsTaskTarget } from "@/lib/tars/ownership";
import { routeTarsOwnedIntent, tarsHoldsTask } from "@/store/tars-owned-control";
import { BRIDGE_BULK_COMMAND, requestBridgeBulkCommand, takeBridgeBulkCommand } from "@/lib/bridge/bulk-command";

type Skipped = { item: BridgeSelectionTarget; reason: string };
type Confirmation = { operation: BridgeControlOperation; targets: BridgeSelectionTarget[]; skipped: Skipped[]; description?: string } | { operation: "read"; description: string };
const targetOf = (row: BridgeTaskRow): BridgeSelectionTarget => ({ ...row, taskId: row.task.id });
function controlFacts(rows: readonly BridgeTaskRow[]): BridgeControlFacts {
  const runs = useBridgeAgentRunsStore.getState().details;
  const running = new Set<string>();
  const waiting = new Set<string>();
  const liveTaskIds = new Set(rows.filter(row => row.activeTurnId || findActiveTaskRun(runs, row.workspaceId, row.task.id)).map(row => row.task.id));
  const parents = new Map(rows.map(row => [row.task.id, row.task.parentTaskId]));
  for (const id of [...liveTaskIds]) {
    let parent = parents.get(id);
    const seen = new Set<string>();
    while (parent && !seen.has(parent)) { seen.add(parent); liveTaskIds.add(parent); parent = parents.get(parent); }
  }
  for (const row of rows) {
    if (liveTaskIds.has(row.task.id)) running.add(row.key);
    if (isBridgeAnswerNeed(row.need) || row.status === "waiting-approval" || row.status === "waiting-input") waiting.add(row.key);
  }
  return { running, waiting };
}
export function BridgeStopAllButton({ rows, loading = false }: { rows: readonly BridgeTaskRow[]; loading?: boolean }) {
  const { t } = useTranslation(["bridge", "panes"]);
  const runs = useBridgeAgentRunsStore(state => state.details);
  const hasRunning = rows.some(row => row.activeTurnId || findActiveTaskRun(runs, row.workspaceId, row.task.id));
  return hasRunning ? <Button variant="outlined" size="sm" disabled={loading} onClick={() => requestBridgeBulkCommand({operation:"stop"})}>{t("bridge:bulk.stopAll")}</Button> : null;
}
export function BridgeBulkControl({ rows, loading = false, onOpenTask }: { loading?: boolean; rows: readonly BridgeTaskRow[]; onOpenTask: (target: BridgeSelectionTarget) => void }) {
  const { t } = useTranslation(["bridge", "panes"]);
  const runsLoaded = useBridgeAgentRunsStore(state => state.loaded);
  const runDetails = useBridgeAgentRunsStore(state => state.details);
  const waiting = loading || Boolean(window.api?.agentRuns && !runsLoaded);
  const selectedKeys = useBridgeSelectionStore(state => state.selectedKeys);
  const visibleTargets = useBridgeSelectionStore(state => state.visibleTargets);
  const selected = visibleTargets.filter(target => selectedKeys.has(target.key));
  const attention = useBridgeAttention(state => state.items);
  const selectedIds = new Set(selected.map(item => JSON.stringify([item.workspaceId,item.taskId])));
  const items = attention.filter(item => selectedIds.has(JSON.stringify([item.workspaceId,item.taskId])));
  const bulk = useBridgeBulkActions();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const previewSequence = useRef(0);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [narrow, setNarrow] = useState(false);
  const toolbarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = toolbarRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => { if (entry) setNarrow(entry.contentRect.width < 640); });
    observer.observe(element);
    return () => observer.disconnect();
  }, [selected.length > 0]);
  const selectedSignature = JSON.stringify(selected.map(item => item.key));
  useEffect(() => { previewSequence.current++; }, [selectedSignature]);
  useEffect(() => () => { previewSequence.current++; }, []);
  useEffect(() => { previewSequence.current++; }, [selectedKeys]);
  const reasonText = (reason: string) => {
    switch (reason) {
      case "no-running-work": return t("bridge:bulk.noRunningWork");
      case "live-work": case "running": case "active-turn": case "active-child": case "active-run": return t("bridge:bulk.liveWork");
      case "pending-interaction": case "waiting": return t("bridge:bulk.waiting");
      case "not-archived": return t("bridge:bulk.archiveFirst");
      case "protected": case "managed-task": case "managed": case "owner-managed": return t("bridge:bulk.protected");
      case "owned": case "tars-owned": return t("bridge:bulk.managedByTars");
      case "partial-stop": case "failed": return t("bridge:bulk.actionFailed");
      case "loading": return t("bridge:bulk.loading");
      case "workspace-archived": return t("bridge:bulk.workspaceArchived");
      case "workspace-deleted": return t("bridge:bulk.workspaceDeleted");
      case "unavailable": return t("bridge:bulk.unavailable");
      default: return t("bridge:bulk.changed");
    }
  };
  const describeSkipped = (skipped: Skipped[]) => skipped.map(({item,reason}) => `${item.task?.title ?? item.taskId}: ${reasonText(reason)}`).join("; ");
  const facts = controlFacts(rows);
  for (const item of attention) if (item.kind === "approval" || item.kind === "user-input") {
    for (const target of selected) if (target.taskId === item.taskId && target.workspaceId === item.workspaceId) (facts.waiting as Set<string>).add(target.key);
  }
  const plans = { stop: planBridgeControl("stop", selected, facts), archive: planBridgeControl("archive", selected, facts), delete: planBridgeControl("delete", selected, facts) };
  const execute = async (operation: BridgeControlOperation, targets: BridgeSelectionTarget[], excluded: Skipped[]) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setConfirmation(null);
    try {
      const versions = new Map<string, string | undefined>();
      const result = await runBridgeControl(targets, async target => {
        if (operation === "delete") { const outcome = await deleteBridgeTask(target); return outcome.ok ? null : outcome.reason ?? "changed"; }
        if (operation === "archive") {
          const freshPlan = planBridgeControl(operation, [target], controlFacts(rows));
          if (freshPlan.skipped.length) return freshPlan.skipped[0]!.reason;
          const run = findActiveTaskRun(useBridgeAgentRunsStore.getState().details,target.workspaceId,target.taskId);
          if (await tarsHoldsTask(tarsTaskTarget(target.taskId,target.workspaceId,run))) return "owned";
          const reason = await archiveBridgeTask(target);
          if (!reason) versions.set(target.key, bridgeArchiveVersion(target));
          return reason;
        }
        const runs = useBridgeAgentRunsStore.getState();
        if (!runs.loaded && window.api?.taskControl) return "loading";
        const run = findActiveTaskRun(runs.details,target.workspaceId,target.taskId);
        const outcome = await stopBridgeItem({
          routeOwnership: async () => (await routeTarsOwnedIntent({target:tarsTaskTarget(target.taskId,target.workspaceId,run),intent:"pause",source:"bridge"})).kind,
          stop: async keepAgentRun => {
            await ensureBridgeWorkspace(target);
            return useAppStore.getState().abortTaskTurn({taskId:target.taskId,keepAgentRun,cascade:!keepAgentRun});
          },
        });
        return outcome === "stopped" ? null : outcome === "managed" ? "owned" : "changed";
      }, operation === "archive" ? 1 : 4);
      const skipped = [...excluded,...result.skipped];
      const title = t(`bridge:bulk.${operation}Result`,{count:result.changed.length,skipped:skipped.length});
      const description = describeSkipped(skipped);
      if (operation === "archive" && result.changed.length) offerUndoToast(title,{description,undoLabel:t("bridge:bulk.undo"),onUndo:async () => {
        const undone = await runBridgeControl(result.changed,target => archiveBridgeTask(target,true,versions.get(target.key)),1);
        if (undone.skipped.length) toast.error(t("bridge:bulk.undoSkipped",{count:undone.skipped.length}));
      }});
      else toast(title,{description});
    } finally { busyRef.current = false; setBusy(false); }
  };
  const openStop = async (candidates: BridgeSelectionTarget[]) => {
    const sequence = ++previewSequence.current;
    let plan = planBridgeControl("stop",candidates,controlFacts(rows));
    let turns = plan.applicable.filter(item => item.activeTurnId).length;
    let children = 0;
    let runs = plan.applicable.filter(item => findActiveTaskRun(useBridgeAgentRunsStore.getState().details,item.workspaceId,item.taskId)).length;
    let owned = 0;
    try {
      if (window.api?.taskControl?.previewStop) {
        const preview = await window.api.taskControl.previewStop({targets:candidates.map(({workspaceId,taskId}) => ({workspaceId,taskId}))});
        if (sequence !== previewSequence.current) return;
        if (!preview.ok) { toast.error(t("bridge:bulk.previewFailed")); return; }
        const live = new Set(preview.items.filter(item => item.turns || item.children || item.runs).map(item => JSON.stringify([item.workspaceId,item.taskId])));
        const running = new Set(candidates.filter(item => live.has(JSON.stringify([item.workspaceId,item.taskId]))).map(item => item.key));
        plan = planBridgeControl("stop",candidates,{running,waiting:new Set()});
        ({turns,children,runs} = preview);
        owned = preview.items.filter(item => live.has(JSON.stringify([item.workspaceId,item.taskId]))).reduce((sum,item) => sum + item.owned,0);
      }
      if (sequence !== previewSequence.current) return;
      setConfirmation({operation:"stop",targets:plan.applicable,skipped:plan.skipped,description:t("bridge:bulk.stopSummary",{turns,children,runs,tars:owned})});
    } catch { if (sequence === previewSequence.current) toast.error(t("bridge:bulk.previewFailed")); }
  };
  const openAction = (operation: "archive" | "delete") => {
    const plan = plans[operation];
    setConfirmation({operation,targets:plan.applicable,skipped:plan.skipped,description:describeSkipped(plan.skipped)});
  };
  useEffect(() => {
    const handle = () => {
      if (waiting) return;
      const command = takeBridgeBulkCommand();
      if (!command) return;
      if (command.operation === "stop") void openStop(rows.filter(row => !command.repositoryPath || row.repositoryPath === command.repositoryPath).map(targetOf));
      else if (command.operation === "read") setConfirmation({operation:"read",description:t("bridge:bulk.readsCanBeReopened")});
      else {
        const workspaceId = useAppStore.getState().activeWorkspaceId;
        const ended = rows.filter(row => row.workspaceId === workspaceId && Object.values(runDetails).some(({agentRun:run}) => run.workspaceId === workspaceId && run.leadTaskId === row.task.id && !isActiveAgentRunState(run.state))).map(targetOf);
        const plan = planBridgeControl("archive",ended,controlFacts(rows));
        setConfirmation({operation:"archive",targets:plan.applicable,skipped:plan.skipped,description:describeSkipped(plan.skipped)});
      }
    };
    window.addEventListener(BRIDGE_BULK_COMMAND,handle); handle();
    return () => window.removeEventListener(BRIDGE_BULK_COMMAND,handle);
  });
  const reviewPlan = planBridgeOutcomeReview(items);
  const snoozePlan = planBridgeAttentionSnooze(items,3_600_000);
  const snoozeItems: DropdownMenuItem[] = ([3_600_000,14_400_000,86_400_000,604_800_000] as const).map((duration,index) => ({label:t((["bridge:bulk.snooze0","bridge:bulk.snooze1","bridge:bulk.snooze2","bridge:bulk.snooze3"] as const)[index]!,{count:countBridgeBulkPlan(snoozePlan)}),disabled:bulk.applying,onSelect:() => { void bulk.apply(planBridgeAttentionSnooze(items,duration)); }}));
  const more: DropdownMenuItem[] = [];
  /** One write per batch: the read mark owns outputs, completions and attention alike. */
  const markTasks = async (targets: readonly { workspaceId: string; taskId: string }[], read: boolean) => {
    if (busyRef.current || !targets.length) return;
    busyRef.current = true; setBusy(true);
    try {
      for (let offset = 0; offset < targets.length; offset += TASK_READ_BATCH_LIMIT) {
        await setTaskReadStates({targets:targets.slice(offset,offset+TASK_READ_BATCH_LIMIT).map(({workspaceId,taskId}) => ({workspaceId,taskId})),read});
      }
    } catch { toast(t("panes:taskReading.failed")); }
    finally { busyRef.current = false; setBusy(false); }
  };
  more.push({label:t("bridge:bulk.markTasksRead",{count:selected.length}),onSelect:() => { void markTasks(selected,true); }});
  more.push({label:t("bridge:bulk.markTasksUnread",{count:selected.length}),onSelect:() => { void markTasks(selected,false); }});
  if (narrow) {
    if (plans.stop.applicable.length) more.push({label:t("bridge:bulk.stop",{count:plans.stop.applicable.length}),onSelect:() => { void openStop(selected); }});
    if (plans.archive.applicable.length) more.push({label:t("bridge:bulk.archive",{count:plans.archive.applicable.length}),onSelect:() => openAction("archive")});
    if (countBridgeBulkPlan(snoozePlan)) more.push(...snoozeItems);
  }
  if (countBridgeBulkPlan(reviewPlan)) more.push({label:t("bridge:bulk.review",{count:countBridgeBulkPlan(reviewPlan)}),onSelect:() => { void bulk.apply(reviewPlan); }});
  if (selected.length === 1) more.push({label:t("bridge:bulk.openCount",{count:1}),onSelect:() => onOpenTask(selected[0]!)});
  if (plans.delete.applicable.length) more.push({label:t("bridge:bulk.delete",{count:plans.delete.applicable.length}),tone:"danger",onSelect:() => openAction("delete")});
  return <>
    {selected.length > 0 ? <Toolbar ref={toolbarRef} data-bridge-bulk-control="true" aria-label={t("bridge:bulk.selectionActions")} xstyle={styles.bar}>
      <BridgeSelectionStatus />
      <Tooltip content={t("bridge:bulk.clear")} shortcut="Esc"><Button size="2xs" variant="quiet" iconOnly aria-label={t("bridge:bulk.clear")} onClick={() => useBridgeSelectionStore.getState().clear()}><X /></Button></Tooltip>
      <ToolbarDivider />
      {!narrow ? <ToolbarButtonGroup>
        {plans.stop.applicable.length ? <Button size="xs" variant="outlined" disabled={busy || waiting} onClick={() => void openStop(selected)}>{t("bridge:bulk.stop",{count:plans.stop.applicable.length})}</Button> : null}
        {plans.archive.applicable.length ? <Button size="xs" variant="outlined" disabled={busy || waiting} onClick={() => openAction("archive")}>{t("bridge:bulk.archive",{count:plans.archive.applicable.length})}</Button> : null}
        {countBridgeBulkPlan(snoozePlan) ? <DropdownMenu trigger={<Button size="xs" variant="quiet" disabled={bulk.applying}>{t("bridge:bulk.snoozeMenu",{count:countBridgeBulkPlan(snoozePlan)})}</Button>} groups={[{items:snoozeItems}]} /> : null}
      </ToolbarButtonGroup> : null}
      {more.length ? <DropdownMenu trigger={<Button size="xs" variant="quiet" disabled={busy || waiting}>{t("bridge:bulk.more")}</Button>} groups={[{items:more}]} /> : null}
    </Toolbar> : null}
    <ConfirmDialog tone={confirmation?.operation === "archive" || confirmation?.operation === "read" ? "neutral" : "danger"} open={Boolean(confirmation)} defaultFocus="cancel" loading={busy} title={confirmation ? confirmation.operation === "read" ? t("bridge:bulk.readConfirm") : t(`bridge:bulk.${confirmation.operation}Confirm`,{count:confirmation.targets.length}) : ""} description={confirmation?.operation === "delete" ? [t("bridge:bulk.irreversible"),confirmation.description].filter(Boolean).join(" ") : confirmation?.description} onCancel={() => {previewSequence.current++;setConfirmation(null);}} onConfirm={() => {
      if (!confirmation) return;
      if (confirmation.operation === "read") {
        setConfirmation(null);
        const plan = planBridgeOutcomeTaskRead(attention);
        void markTasks(plan.targets,true);
        if (plan.notificationIds.length) void bulk.apply({results:[],notificationIds:plan.notificationIds,snoozes:[]});
      }
      else void execute(confirmation.operation,confirmation.targets,confirmation.skipped);
    }} />
  </>;
}
const styles = stylex.create({bar:{display:"flex",flexWrap:"nowrap",alignItems:"center",whiteSpace:"nowrap",minWidth:0,width:"100%",gap:vars["--aui-space-8"],padding:vars["--aui-space-8"]}});
