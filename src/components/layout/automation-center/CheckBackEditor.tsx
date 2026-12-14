import { PromptTextarea } from "@/components/ai-elements/PromptTextarea";
import { describeAutomationDraftIssue } from "@/lib/automation-presentation";
import { i18n, useTranslation } from "@/i18n";
import { useMemo, useState } from "react";
import { sx } from "@/components/aui/utils/stylex";
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@/components/ui";
import { ChoiceButtons } from "@/components/layout/settings-dialog.shared";
import { isTaskManaged } from "@/lib/tasks";
import type { AutomationSchedule } from "@/lib/automations";
import type { ScheduleKind } from "@/lib/schedule-rows";
import {
  WakeUpUpsertInputSchema,
  type WakeUp,
  type WakeUpTrigger,
} from "@/lib/supervision/wake-up-policy";
import {
  AUTO_PULL_REQUEST_WATCH_EVENTS,
  DEFAULT_PULL_REQUEST_WATCH_PROMPT,
  type PullRequestWatchEvent,
} from "@/lib/supervision/pull-request-watch";
import { useAppStore } from "@/store/app.store";
import { CadenceSection, FormLabel, SectionHeading } from "./AutomationEditor";
import { editorStyles } from "./automation-editor.styles";
import { PullRequestWatchEvents } from "./PullRequestWatchEvents";
import { ScheduleKindSwitch } from "./ScheduleKindSwitch";

const DEFAULT_SCHEDULE: AutomationSchedule = { every: 1, unit: "hours" };

// i18n-ignore: model-facing prompt examples inserted verbatim into task instructions
const PROMPT_IDEAS = [
  "Re-check CI on the pull request. Report only on change.",
  "Look for new pull request feedback and address it.",
] as const;

type When = "cadence" | "completion" | "pull_request";

function whenOf(trigger: WakeUpTrigger | undefined): When {
  if (trigger?.kind === "completion") return "completion";
  if (trigger?.kind === "pull_request") return "pull_request";
  return "cadence";
}

/**
 * The create/edit sheet for "Check back on a task": What (prompt) · Where (an
 * existing task) · When (cadence, when its subagents finish, or when its pull
 * request needs fixing). It writes the wake-up record underneath.
 */
export function CheckBackEditor(props: {
  /** The check-back being edited; null when creating. */
  wakeUp: WakeUp | null;
  /** Task to preselect when creating. */
  taskId?: string | null;
  taskTitle?: string | null;
  onKindChange: (kind: ScheduleKind) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { t: tI18n } = useTranslation(["automation"]);
  const { wakeUp } = props;
  const tasks = useAppStore((state) => state.tasks);
  const activeWorkspaceId = useAppStore((state) => state.activeWorkspaceId);
  const taskOptions = useMemo(
    () => tasks.filter((task) => !task.archivedAt && !isTaskManaged(task)),
    [tasks, i18n.resolvedLanguage],
  );
  const [taskId, setTaskId] = useState(wakeUp?.taskId ?? props.taskId ?? "");
  const [prompt, setPrompt] = useState(wakeUp?.prompt ?? "");
  const [when, setWhen] = useState<When>(whenOf(wakeUp?.trigger));
  const [events, setEvents] = useState<PullRequestWatchEvent[]>(
    wakeUp?.trigger.kind === "pull_request" ? wakeUp.trigger.events : [...AUTO_PULL_REQUEST_WATCH_EVENTS],
  );
  const [draft, setDraft] = useState({
    enabled: true,
    schedule: wakeUp?.trigger.kind === "schedule" ? wakeUp.trigger.schedule : DEFAULT_SCHEDULE,
  });
  const [saving, setSaving] = useState(false);
  const workspaceId = wakeUp?.workspaceId ?? activeWorkspaceId;

  async function save() {
    if (when === "pull_request" && events.length === 0) {
      toast.error(tI18n("automation:checkBackEditor.pickAnEvent"));
      return;
    }
    const trigger: WakeUpTrigger =
      when === "completion"
        ? { kind: "completion" }
        : when === "pull_request"
          ? { kind: "pull_request", events }
          : { kind: "schedule", schedule: draft.schedule };
    const parsed = WakeUpUpsertInputSchema.safeParse({
      workspaceId,
      taskId,
      // A watch sends what it found with every wake; without an instruction of
      // its own it uses Stave's fix-and-push one.
      prompt: when === "pull_request" && !prompt.trim() ? DEFAULT_PULL_REQUEST_WATCH_PROMPT : prompt,
      trigger,
      maxOccurrences: wakeUp?.maxOccurrences ?? null,
      expiresAt: wakeUp?.expiresAt ?? null,
    });
    if (!parsed.success) {
      toast.error(!taskId ? tI18n("automation:checkBackEditor.pickATaskToCheckBackOn") : (describeAutomationDraftIssue(parsed.error.issues[0], tI18n)));
      return;
    }
    const api = window.api?.wakeUps;
    if (!api) {
      toast.error(tI18n("automation:checkBackEditor.schedulesAreAvailableInTheStaveDesktop"));
      return;
    }
    setSaving(true);
    try {
      const result = wakeUp
        ? await api.update({ id: wakeUp.id, input: parsed.data })
        : await api.create(parsed.data);
      if (!result.ok) {
        toast.error(result.message ?? tI18n("automation:checkBackEditor.failedToSaveTheSchedule"));
        return;
      }
      toast.success(wakeUp ? tI18n("automation:checkBackEditor.scheduleUpdated") : tI18n("automation:checkBackEditor.scheduleCreated"));
      props.onSaved();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tI18n("automation:checkBackEditor.failedToSaveTheSchedule"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={sx(editorStyles.root)}>
      <div className={sx(editorStyles.header)}>
        <div className={sx(editorStyles.headerText)}>
          <div className={sx(editorStyles.headerTitle)}>{wakeUp ? tI18n("automation:checkBackEditor.editSchedule") : tI18n("automation:checkBackEditor.newSchedule")}</div>
          <div className={sx(editorStyles.headerSubtitle)}>
            {tI18n("automation:checkBackEditor.resumesTheSameTaskWhileTheStave")}</div>
        </div>
        <div className={sx(editorStyles.headerActions)}>
          <Button size="sm" variant="ghost" xstyle={editorStyles.headerButtonQuiet} onClick={props.onCancel} disabled={saving}>
            {tI18n("automation:checkBackEditor.cancel")}</Button>
          <Button size="sm" xstyle={editorStyles.headerButton} onClick={() => void save()} disabled={saving}>
            {saving ? tI18n("automation:checkBackEditor.saving") : tI18n("automation:checkBackEditor.save")}
          </Button>
        </div>
      </div>

      <div className={sx(editorStyles.body)}>
        <div className={sx(editorStyles.bodyColumn)}>
          <section className={sx(editorStyles.section)}>
            <SectionHeading title={tI18n("automation:checkBackEditor.what")} />
            <FormLabel
              label={tI18n("automation:checkBackEditor.instructions")}
              description={
                when === "pull_request"
                  ? tI18n("automation:checkBackEditor.pullRequestPromptDescription")
                  : tI18n("automation:checkBackEditor.sentToTheTaskEachTimeIt")
              }
            >
              <PromptTextarea controlOnly
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                placeholder={when === "pull_request" ? DEFAULT_PULL_REQUEST_WATCH_PROMPT : PROMPT_IDEAS[0]}
                xstyle={editorStyles.promptControl}
              />
            </FormLabel>
            {prompt.trim() || when === "pull_request" ? null : (
              <div className={sx(editorStyles.chipRow)}>
                {PROMPT_IDEAS.map((idea) => (
                  <Button key={idea} type="button" size="sm" variant="ghost" xstyle={editorStyles.cadenceChip} onClick={() => setPrompt(idea)}>
                    {idea}
                  </Button>
                ))}
              </div>
            )}
          </section>

          <section className={sx(editorStyles.section)}>
            <SectionHeading title={tI18n("automation:checkBackEditor.where")} description={tI18n("automation:checkBackEditor.resumesThisTaskInItsOwnSession")} />
            {wakeUp ? null : <ScheduleKindSwitch value="check-back" onChange={props.onKindChange} />}
            <Select value={taskId} onValueChange={setTaskId} disabled={Boolean(wakeUp)}>
              <SelectTrigger className={sx(editorStyles.repositorySelect)} aria-label={tI18n("automation:checkBackEditor.task")}>
                <SelectValue placeholder={tI18n("automation:checkBackEditor.selectATask")}>
                  {taskOptions.find((task) => task.id === taskId)?.title ?? props.taskTitle ?? undefined}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {taskOptions.map((task) => (
                  <SelectItem key={task.id} value={task.id}>
                    {task.title}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </section>

          <section className={sx(editorStyles.section)}>
            <SectionHeading title={tI18n("automation:checkBackEditor.when")} />
            <ChoiceButtons
              aria-label={tI18n("automation:checkBackEditor.when")}
              value={when}
              options={[
                { value: "cadence", label: tI18n("automation:checkBackEditor.onACadence") },
                { value: "completion", label: tI18n("automation:checkBackEditor.whenSubagentsFinish") },
                { value: "pull_request", label: tI18n("automation:checkBackEditor.whenPullRequestNeedsFixing") },
              ]}
              onChange={setWhen}
            />
            {when === "cadence" ? (
              <CadenceSection draft={draft} onDraftChange={setDraft} manual={false} heading={false} />
            ) : null}
            {when === "pull_request" ? <PullRequestWatchEvents value={events} onChange={setEvents} /> : null}
          </section>
        </div>
      </div>
    </div>
  );
}
