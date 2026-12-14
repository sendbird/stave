import { useLayoutEffect, useState } from "react";
import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { localStack } from "@/lib/ui-layers.stylex";
import { sx } from "@/components/aui/utils/stylex";
import { ActionButton } from "@/components/system/ActionButton";
import { AgentRunBarView } from "@/components/agent-runs/AgentRunBar";
import { ComposerShelfSurface } from "@/components/session/composer-shelf/ComposerShelf";
import { AgentRunDetailView } from "@/components/agent-runs/AgentRunPanel";
import { AgentRunReportView } from "@/components/agent-runs/AgentRunReportView";
import { SignOffCard } from "@/components/agent-runs/SignOffCard";
import { EvidenceList } from "@/components/agent-runs/EvidenceList";
import { StageDividerView } from "@/components/agent-runs/StageDivider";
import { AgentRunPromptRow, AgentRunStageCard } from "@/components/agent-runs/AgentRunPrompt";
import { BridgeAgentRunStrip } from "@/components/agent-runs/BridgeAgentRunStrip";
import { useBridgeAgentRunsStore } from "@/store/bridge-agent-runs-store";
import { WakeUpSectionView } from "@/components/agent-runs/WakeUpSection";
import type { WakeUp } from "@/lib/supervision/wake-up-policy";
import type { AgentRunDetail } from "@/lib/agent-runs/api";
import {
  createAgentRun,
  listExternalEffectStages,
  type AgentRunEvent,
  type AgentRunStageRecord,
} from "@/lib/agent-runs/domain";
import { buildAgentRunReport } from "@/lib/agent-runs/report";
import { projectAgentRunActiveTime } from "@/lib/agent-runs/active-time";
import type { AgentRunRouteObservation } from "@/lib/agent-runs/route-observation";
import { createWorkflowFromStarter, findWorkflowStarter } from "@/dev/fixtures/legacy-workflow-starters";
import { applyAppLocale } from "@/i18n";
import { applyCustomTheme, applyThemeClass } from "@/lib/themes/apply";
import { BUILTIN_CUSTOM_THEMES } from "@/lib/themes/builtin-themes";
import { agentRunBridgeDetails, AgentRunPreviewCases } from "./agent-run-cases";
import { buildAgentRunFixtures } from "./agent-run-fixtures";
import { PlanVisibilityCases } from "./plan-visibility-cases";
import { StageProgressCases, type ProgressCase } from "./progress-cases";

/*
 * Dev-only preview of the agent run surfaces, rendered from fixtures:
 * `?stavePreview=agent-run`. Every state the Lens pass checks is on one page.
 */

const START = new Date(Date.now() - 22 * 60_000);
const at = (minutes: number) => new Date(START.getTime() + minutes * 60_000).toISOString();

const workflow = createWorkflowFromStarter(findWorkflowStarter("request-to-pr")!, {
  now: START,
  id: "workflow_preview",
});
const created = createAgentRun({
  id: "agent-run-preview",
  input: {
    workspaceId: "preview-workspace",
    leadTaskId: "preview-task",
    workflow,
    assignment: "Fix billing table overflow on narrow screens.",
    consent: {
      checkIns: "plan-and-publishing",
      permissionMode: "guided",
      authorizedEffectStageIds: listExternalEffectStages(workflow).map((stage) => stage.id),
    },
  },
  repositoryPath: "/tmp/preview-project",
  fingerprint: { providerId: "claude-code", model: "sonnet" },
  now: START,
});

function record(stageId: string, patch: Partial<AgentRunStageRecord>): AgentRunStageRecord {
  return { ...created.upserts[0]!, stageId, ...patch };
}

const understand = record("understand", {
  status: "completed",
  startedAt: at(0),
  endedAt: at(3),
  reportRevision: 1,
  report: {
    outcome: "complete",
    summary: "Overflow comes from the fixed-width amount column; scope limited to the billing table.",
    decisions: [{ decision: "Limit scope to the billing table", reason: "Other tables use the shared grid." }],
    evidence: [{ label: "Slack thread", kind: "link", ref: "https://example.com/thread" }],
    artifacts: [],
    acceptanceCriteria: [
      { text: "Table scrolls horizontally below 768px", status: "met" },
      { text: "No layout shift on desktop", status: "unverified" },
    ],
    reportedAt: at(3),
    turnId: "turn-1",
  },
});
const build = record("build", {
  status: "completed",
  startedAt: at(4),
  endedAt: at(13),
  reportRevision: 1,
  report: {
    outcome: "complete",
    summary: "Wrapped the table in a scroll container with a container query.",
    decisions: [{ decision: "Container query instead of a resize listener", reason: "Keeps SSR stable." }],
    evidence: [
      { label: "Typecheck", kind: "check", command: "bun run typecheck", toolCallId: "call-typecheck" },
      { label: "Visual check at 375px", kind: "observation" },
    ],
    artifacts: [],
    reportedAt: at(13),
    turnId: "turn-2",
  },
  facts: {
    diff: { filesChanged: 4, insertions: 82, deletions: 17 },
    commands: [{ command: "bun run typecheck", exitCode: 0, toolCallId: "call-typecheck" }],
    toolCalls: [],
    action: null,
  },
});

function detail(
  currentStageIndex: number,
  current: Partial<AgentRunStageRecord>,
  agentRun: Partial<AgentRunDetail["agentRun"]> = {},
  events: AgentRunEvent[] = [],
): AgentRunDetail {
  const stageId = workflow.stages[currentStageIndex]!.id;
  // Stages between Build and the current one are done.
  const between = workflow.stages
    .slice(2, currentStageIndex)
    .map((stage) => record(stage.id, { status: "completed", startedAt: at(14), endedAt: at(15) }));
  return {
    agentRun: { ...created.agentRun, currentStageIndex, turnCount: 5, ...agentRun },
    stages: [understand, build, ...between, record(stageId, { startedAt: at(14), ...current })],
    events: [
      {
        id: "e1",
        agentRunId: "agent-run-preview",
        sequence: 1,
        kind: "stage-completed",
        idempotencyKey: null,
        detail: { stageId: "build", attempt: 1 },
        createdAt: at(14),
      },
      ...events,
    ],
    report: null,
    usage: { turns: 5, measuredTurns: 5, inputTokens: 148_000, outputTokens: 21_400, costUsd: 0.84 },
  };
}

const live = detail(2, { status: "running" });

/** A host-observed turn of a stage, with the usage it reported. */
function routed(stageId: string, turnId: string, costUsd: number, tokens: number): AgentRunRouteObservation {
  return {
    decisionId: `decision-${turnId}`, turnId, stageId, attempt: 1, selection: null, providerChanged: null,
    effectiveModel: null, effectiveEffort: null, turnOutcome: "completed", attemptStatus: null, latestInAttempt: true,
    usage: { inputTokens: Math.round(tokens * 0.87), outputTokens: Math.round(tokens * 0.13), totalCostUsd: costUsd },
    reportedCostUsd: costUsd,
  };
}
const clockEvent = (sequence: number, kind: AgentRunEvent["kind"], minutes: number): AgentRunEvent => ({
  id: `clock-${sequence}`, agentRunId: "agent-run-preview", sequence, kind, idempotencyKey: null, detail: {}, createdAt: at(minutes),
});
/**
 * The live run as a current host reports it: paused for four minutes and
 * waiting on an approval for two, so its active time is shorter than its age,
 * and each stage's turns with what they reported.
 */
const liveWithHostClock: AgentRunDetail = {
  ...live,
  activeTime: projectAgentRunActiveTime(live.agentRun, [
    clockEvent(1, "agent-run-started", 0),
    clockEvent(2, "paused", 5),
    clockEvent(3, "resumed", 9),
    clockEvent(4, "user-wait-started", 15),
    clockEvent(5, "user-wait-ended", 17),
  ]),
  routing: [routed("understand", "turn-1", 0.12, 24_000), routed("build", "turn-2", 0.51, 102_000), routed("verify", "turn-5", 0.21, 43_400)],
};
const takenOver = detail(2, { status: "running" }, {
  state: "paused",
  pauseReason: "taken-over",
  reasonDetail: "You took over.",
});
const signOff = detail(2, { status: "awaiting-sign-off", startedAt: null });
const blocked = detail(2, {
  status: "blocked",
  blockReason: "agent-blocked",
  detail: "Which breakpoint should the table switch at: 768px or 1024px?",
});
const stuck = detail(4, { status: "stuck", detail: "e2e has been pending for 45 minutes." });
const unavailable = detail(2, {
  status: "blocked",
  blockReason: "reporting-unavailable",
  detail: "Stave's local tools are unreachable, so the agent could not report this stage.",
});
const completedAggregate = {
  agentRun: { ...created.agentRun, state: "stopped" as const, stopReason: "task-unavailable" as const, reasonDetail: "The lead task was archived.", currentStageIndex: 2, turnCount: 11, updatedAt: at(34) },
  stages: [understand, build, record("verify", { status: "cancelled", startedAt: at(14), endedAt: at(34), detail: "The run was cancelled." })],
};
const completed: AgentRunDetail = {
  ...completedAggregate,
  events: [],
  report: buildAgentRunReport({
    aggregate: completedAggregate,
    workspace: {
      branch: "fix/billing-overflow",
      branchPushed: true,
      openPullRequest: { url: "https://github.com/acme/app/pull/612", number: 612, isDraft: true },
    },
    endedAt: new Date(at(34)),
  }),
};
completed.report = { ...completed.report!, usage: { turns: 11, measuredTurns: 11, inputTokens: 402_000, outputTokens: 51_000, costUsd: 2.37 } };

const lastStageIndex = workflow.stages.length - 1;
const firstStage: AgentRunDetail = {
  ...live,
  agentRun: { ...live.agentRun, currentStageIndex: 0, turnCount: 1 },
  stages: [record("understand", { status: "running", startedAt: at(0) })],
  events: [],
};
const done = detail(lastStageIndex, { status: "completed", endedAt: at(21) }, { state: "completed", updatedAt: at(21) });
const cancelled = detail(3, { status: "cancelled", endedAt: at(18) }, { state: "cancelled", updatedAt: at(18) });
const longTitle: AgentRunDetail = {
  ...live,
  agentRun: {
    ...live.agentRun,
    workflow: {
      ...workflow,
      stages: workflow.stages.map((stage, index) =>
        index === 2 ? { ...stage, title: "Verify the billing table at every breakpoint and theme" } : stage,
      ),
    },
  },
};
const progressCases: ProgressCase[] = [
  ["Running · stage 3 of 6", live],
  ["First stage · starts at zero", firstStage],
  ["Long stage title", longTitle],
  ["Waiting for your sign-off", signOff],
  ["Paused · you took over", takenOver],
  ["Blocked", blocked],
  ["Stuck", stuck],
  ["Stopped", completed, "attention"],
  ["Cancelled", cancelled],
  ["Done", done],
];
const progressSteps: AgentRunDetail[] = [
  firstStage,
  ...workflow.stages.slice(2).map((_, offset) => detail(offset + 2, { status: "running" })),
  done,
];

const noop = (async () => ({ ok: true, agentRun: null })) as never;

const previewWakeUp = {
  id: "wake-preview",
  workspaceId: "preview-workspace",
  taskId: "preview-task",
  trigger: { kind: "schedule", schedule: { every: 1, unit: "hours" } },
} as unknown as WakeUp;

function seedBridgeAgentRuns() {
  const as = (detail: AgentRunDetail, id: string, workspaceId: string) => ({
    ...detail,
    agentRun: { ...detail.agentRun, id, workspaceId },
  });
  useBridgeAgentRunsStore.setState({
    details: {
      "bridge-sign-off": as(signOff, "bridge-sign-off", "bridge-a"),
      "bridge-live": as(live, "bridge-live", "bridge-b"),
      "bridge-stuck": as(stuck, "bridge-stuck", "bridge-c"),
      ...agentRunBridgeDetails(),
    },
  });
}

export function AgentRunPreview() {
  const params = new URLSearchParams(window.location.search);
  // `themeId=dracula` applies a built-in theme; `theme=dark` the default dark one.
  const builtinTheme = BUILTIN_CUSTOM_THEMES.find((theme) => theme.id === params.get("themeId")) ?? null;
  const [dark, setDark] = useState(() => (builtinTheme ? builtinTheme.baseMode === "dark" : params.get("theme") === "dark"));
  useLayoutEffect(() => {
    applyCustomTheme({ theme: builtinTheme });
  }, [builtinTheme]);
  useLayoutEffect(() => {
    applyThemeClass({ enabled: dark });
  }, [dark]);
  // `lang=ko` renders the cases in Korean.
  useLayoutEffect(() => { applyAppLocale(params.get("lang") ?? "en"); }, []);
  const now = Date.now();
  const actions = { onTakeOver: () => {}, onResume: () => {}, onOpenPanel: () => {} };
  useLayoutEffect(() => { if (params.get("only") !== "plan-visibility") seedBridgeAgentRuns(); }, []);
  const width = Number(params.get("w")) || null;
  if (params.get("only") === "progress") {
    const runs = buildAgentRunFixtures(new Date(now - 4 * 60_000));
    const runActions = { onStop: () => {}, onTakeControl: () => {} };
    return (
      <main className={sx(styles.page)}>
        <div className={sx(styles.container)} style={width ? { maxWidth: width } : undefined}>
          <div className={sx(styles.header)}>
            <h1 className={sx(styles.heading)}>Stage progress</h1>
            <ActionButton size="xs" onClick={() => setDark((value) => !value)}>
              {dark ? "Light theme" : "Dark theme"}
            </ActionButton>
          </div>
          <StageProgressCases cases={progressCases} steps={progressSteps} now={now} />
          {(
            [
              ["Composer live", "Composer · run, stage 3 of 6", live, "Running the tests", null],
              ["Composer sign-off", "Composer · run waiting for a sign-off", signOff, null, null],
              ["Agent run workflow", "Composer · agent with a workflow, stage 2 of 3", runs.workflow, "Reading the export handler", runActions],
              ["Agent run single stage", "Composer · one-stage agent run: no track", runs.working, "Running the tests", runActions],
            ] as const
          ).map(([id, label, value, phrase, agentActions]) => (
            <section key={id} className={sx(styles.case)} data-preview-case={id}>
              <p className={sx(styles.caption)}>{label}</p>
              <div className={sx(styles.composerStack)}>
                <ComposerShelfSurface>
                  <AgentRunBarView
                    detail={value}
                    nowPhrase={phrase}
                    now={now}
                    reducedMotion={false}
                    actions={actions}
                    agentActions={agentActions ?? undefined}
                  />
                </ComposerShelfSurface>
                <MockComposer placeholder="Reply…" />
              </div>
            </section>
          ))}
          <section className={sx(styles.case)} data-preview-case="Bridge">
            <p className={sx(styles.caption)}>Bridge workspace cards</p>
            <div className={sx(styles.bridge)}>
              {(["bridge-a", "bridge-b", "bridge-c", "bridge-f"] as const).map((workspaceId) => (
                <div key={workspaceId} className={sx(styles.bridgeCard)}>
                  <div className={sx(styles.bridgeHeader)}>
                    <strong>{workspaceId}</strong>
                  </div>
                  <BridgeAgentRunStrip workspaceId={workspaceId} onOpen={() => {}} />
                </div>
              ))}
            </div>
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Panel">
            <p className={sx(styles.caption)}>Progress tab · run running</p>
            <AgentRunDetailView detail={live} now={now} onCommand={noop} onShowTool={() => {}} />
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Report">
            <p className={sx(styles.caption)}>Progress tab · run stopped</p>
            <AgentRunDetailView detail={completed} now={now} onCommand={noop} />
          </section>
        </div>
      </main>
    );
  }
  if (params.get("only") === "agent-run" || params.get("only") === "plan-visibility") {
    return (
      <main className={sx(styles.page)}>
        <div className={sx(styles.container)}>
          <div className={sx(styles.header)}>
            <h1 className={sx(styles.heading)}>Agent run</h1>
            <ActionButton size="xs" onClick={() => setDark((value) => !value)}>
              {dark ? "Light theme" : "Dark theme"}
            </ActionButton>
          </div>
          {params.get("only") === "plan-visibility" ? <PlanVisibilityCases width={width} /> : <AgentRunPreviewCases now={now} width={width} />}
        </div>
      </main>
    );
  }
  return (
    <main className={sx(styles.page)}>
      <div className={sx(styles.container)}>
        <div className={sx(styles.header)}>
          <h1 className={sx(styles.heading)}>Run surfaces</h1>
          <ActionButton size="xs" onClick={() => setDark((value) => !value)}>
            {dark ? "Light theme" : "Dark theme"}
          </ActionButton>
        </div>

        <AgentRunPreviewCases now={now} width={width} />

        <section className={sx(styles.case)} data-preview-case="Verification evidence">
          <p className={sx(styles.caption)}>Check evidence · process status and current work</p>
          <EvidenceList onShowTool={() => {}} evidence={[
            { label: "Failed shell check", kind: "check", command: "bun test", toolCallId: "failed", source: "provider", outcome: "failed", exitCode: 7, freshness: "unknown" },
            { label: "Provider response without a process status", kind: "check", command: "bun run typecheck", source: "provider", outcome: "unknown", exitCode: null, freshness: "unknown" },
            { label: "Successful current workspace check", kind: "check", command: "bun test", source: "stave", outcome: "succeeded", exitCode: 0, freshness: "current" },
            { label: "Workspace changed after the check", kind: "check", command: "bun test", source: "stave", outcome: "succeeded", exitCode: 0, freshness: "stale" },
            { label: "Agent assessment of the documentation", kind: "observation", source: "agent" },
          ]} />
        </section>

        <section className={sx(styles.case)} data-preview-case="Composer live">
          <p className={sx(styles.caption)}>In the composer · a stage turn is running</p>
          <div className={sx(styles.chat)}>
            <p className={sx(styles.message)}>Build is done. The table now scrolls inside its own container below 768px.</p>
            <StageDividerView text="Stage 3 · Verify — started automatically after Build reported done" />
            {/* The turn Stave started for the stage: its card and the full prompt, never the user's bubble. */}
            <AgentRunStageCard stage={{ index: 2, total: 3, title: "Verify", doneWhen: "The project checks pass and the table reads correctly at 375, 768 and 1280px.", instruction: "Run the project checks, then look at the billing table at 375, 768 and 1280px and report what you saw." }} />
            <AgentRunPromptRow text={"# Implementer — Stage 3 of 3: Verify\n\n## Assignment\n\nFix the billing table overflow on narrow screens."} kind="assignment" align="start" />
            <p className={sx(styles.message)}>Running the project checks, then a visual pass at 375, 768 and 1280px.</p>
            <div className={sx(styles.composerStack)}>
              <ComposerShelfSurface><AgentRunBarView detail={live} nowPhrase="Running the tests" now={now} reducedMotion={false} actions={actions} /></ComposerShelfSurface>
              <MockComposer placeholder="Reply to guide Verify — the run carries on" />
            </div>
          </div>
        </section>

        <section className={sx(styles.case)} data-preview-case="Composer sign-off">
          <p className={sx(styles.caption)}>In the composer · waiting for a sign-off</p>
          <div className={sx(styles.chat)}>
            <SignOffCard detail={signOff} onSignOff={() => {}} onAskForChanges={() => {}} onReviewChanges={() => {}} />
            <div className={sx(styles.composerStack)}>
              <ComposerShelfSurface><AgentRunBarView detail={signOff} nowPhrase={null} now={now} reducedMotion={false} actions={actions} /></ComposerShelfSurface>
              <MockComposer placeholder="Reply…" />
            </div>
          </div>
        </section>

        {(
          [
            ["Blocked", blocked],
            ["Stuck", stuck],
            ["Reporting unavailable", unavailable],
            ["Taken over", takenOver],
          ] as const
        ).map(([label, value]) => (
          <section key={label} className={sx(styles.case)} data-preview-case={label}>
            <p className={sx(styles.caption)}>{label}</p>
            <div className={sx(styles.composerStack)}>
              <ComposerShelfSurface><AgentRunBarView detail={value} nowPhrase={null} now={now} reducedMotion={false} actions={actions} /></ComposerShelfSurface>
              <MockComposer placeholder="Reply…" />
            </div>
          </section>
        ))}

        <section className={sx(styles.case, styles.narrow)} data-preview-case="Narrow">
          <p className={sx(styles.caption)}>Narrow width, reduced motion</p>
          <div className={sx(styles.composerStack)}>
            <ComposerShelfSurface><AgentRunBarView detail={live} nowPhrase="Editing files" now={now} reducedMotion actions={actions} /></ComposerShelfSurface>
            <MockComposer placeholder="Reply…" />
          </div>
        </section>

        <section className={sx(styles.case)} data-preview-case="Bridge">
          <p className={sx(styles.caption)}>Bridge workspace cards</p>
          <div className={sx(styles.bridge)}>
            {(["bridge-a", "bridge-b", "bridge-c"] as const).map((workspaceId, index) => (
              <div key={workspaceId} className={sx(styles.bridgeCard)}>
                <div className={sx(styles.bridgeHeader)}>
                  <strong>{["billing-overflow", "csv-export", "header-refactor"][index]}</strong>
                  <span className={sx(styles.caption)}>acme/app</span>
                </div>
                <BridgeAgentRunStrip workspaceId={workspaceId} onOpen={() => {}} />
                <div className={sx(styles.bridgeTasks)}>1 task</div>
              </div>
            ))}
          </div>
        </section>

        <div className={sx(styles.rails)}>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Panel">
            <p className={sx(styles.caption)}>Progress tab · run running</p>
            <div data-testid="agent-run-panel-frame">
              <AgentRunDetailView detail={live} now={now} onCommand={noop} onShowTool={() => {}} />
            </div>
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Panel active time">
            <p className={sx(styles.caption)}>Progress tab · active time and stage spend from the host</p>
            <AgentRunDetailView detail={liveWithHostClock} now={now} onCommand={noop} onShowTool={() => {}} />
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Panel blocked">
            <p className={sx(styles.caption)}>Progress tab · run blocked</p>
            <AgentRunDetailView detail={blocked} now={now} onCommand={noop} onShowTool={() => {}} />
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Report">
            <p className={sx(styles.caption)}>Progress tab · run ended</p>
            <AgentRunDetailView
              detail={completed}
              now={now}
              onCommand={noop}
              reportActions={{
                addToPullRequest: async () => "Added the report to the pull request description.",
                saveDecisions: async () => "Saved 2 decisions as memory candidates. Review them in Memory.",
                shareToSlack: async () => "The task is posting the report to the thread. Its reply shows in the task.",
                suggestedSlackThread: "https://acme.slack.com/archives/C123ABC/p1727000000123456",
              }}
            />
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Report only">
            <p className={sx(styles.caption)}>Run report in the Results tab</p>
            <AgentRunReportView
              report={completed.report!}
              actions={{
                addToPullRequest: async () => "Added the report to the pull request description.",
                saveDecisions: async () => "Saved 2 decisions as memory candidates. Review them in Memory.",
                shareToSlack: async () => "The task is posting the report to the thread. Its reply shows in the task.",
                suggestedSlackThread: "https://acme.slack.com/archives/C123ABC/p1727000000123456",
              }}
            />
          </section>
          <section className={sx(styles.case, styles.rail)} data-preview-case="Wake-ups">
            <p className={sx(styles.caption)}>Wake-ups in the Progress tab</p>
            <WakeUpSectionView
              entry={{
                wakeUp: previewWakeUp,
                summary: {
                  wakeUpId: "wake-preview",
                  taskId: "preview-task",
                  triggerKind: "schedule",
                  state: "scheduled",
                  reason: null,
                  nextRunAt: new Date(now + 12 * 60_000).toISOString(),
                  occurrenceCount: 3,
                  skippedCount: 1,
                },
              }}
              now={now}
              onSetPaused={() => {}}
              onRemove={() => {}}
            />
            <WakeUpSectionView
              entry={{
                wakeUp: previewWakeUp,
                summary: {
                  wakeUpId: "wake-preview",
                  taskId: "preview-task",
                  triggerKind: "schedule",
                  state: "paused",
                  reason: "A run is running on this task. This wake-up resumes when the run ends.",
                  nextRunAt: null,
                  occurrenceCount: 3,
                  skippedCount: 1,
                },
              }}
              now={now}
              onSetPaused={() => {}}
              onRemove={() => {}}
            />
          </section>
        </div>
      </div>
    </main>
  );
}

/** A stand-in for the composer card, for the stacking. */
function MockComposer({ placeholder }: { placeholder: string }) {
  return <div className={sx(styles.composer)}>{placeholder}</div>;
}

const styles = stylex.create({
  page: {
    height: "100vh",
    overflowY: "auto",
    padding: vars["--aui-space-24"],
    backgroundColor: vars["--aui-color-canvas"],
    color: vars["--aui-color-text"],
  },
  container: {
    display: "flex",
    flexDirection: "column",
    gap: vars["--aui-space-32"],
    marginInline: "auto",
    maxWidth: "52rem",
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  heading: { margin: 0, fontSize: vars["--aui-font-size-title"], fontWeight: vars["--aui-font-weight-medium"] },
  case: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"] },
  caption: { margin: 0, color: vars["--aui-color-text-muted"], fontSize: vars["--aui-font-size-caption"] },
  chat: { display: "flex", flexDirection: "column", maxWidth: "46rem" },
  message: {
    margin: 0,
    marginBottom: vars["--aui-space-12"],
    fontSize: vars["--aui-font-size-body"],
    lineHeight: vars["--aui-line-height-relaxed"],
  },
  composerStack: { display: "flex", flexDirection: "column", maxWidth: "46rem" },
  narrow: { maxWidth: 360 },
  rails: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(22rem, 1fr))", gap: vars["--aui-space-24"], alignItems: "start" },
  rail: {
    padding: vars["--aui-space-16"],
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"],
    backgroundColor: vars["--aui-color-surface"],
  },
  bridge: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(16rem, 1fr))", gap: vars["--aui-space-12"] },
  bridgeCard: {
    display: "flex",
    flexDirection: "column",
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars["--aui-color-border"],
    borderRadius: vars["--aui-radius-panel"],
    backgroundColor: vars["--aui-color-surface"],
    overflow: "hidden",
  },
  bridgeHeader: { display: "flex", flexDirection: "column", gap: vars["--aui-space-2"], padding: vars["--aui-space-12"], fontSize: vars["--aui-font-size-body"] },
  bridgeTasks: {
    padding: vars["--aui-space-12"],
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: vars["--aui-color-border-subtle"],
    color: vars["--aui-color-text-muted"],
    fontSize: vars["--aui-font-size-caption"],
  },
  composer: {
    position: "relative",
    zIndex: localStack["--stave-stack-raised"],
    minHeight: 96,
    padding: vars["--aui-space-12"],
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: vars["--aui-color-border"],
    borderRadius: "0.75rem",
    backgroundColor: vars["--aui-color-surface-raised"],
    color: vars["--aui-color-text-placeholder"],
    fontSize: vars["--aui-font-size-body"],
    boxShadow: vars["--aui-elevation-raised"],
  },
});
