import { i18n, useTranslation } from "@/i18n";
import { formatDuration } from "@/i18n/format";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { Tooltip } from "@/components/aui/components/Tooltip";
import {
  Check,
  ClipboardList,
  Copy,
  Crosshair,
  File,
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  ListChecks,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Timer,
  Wrench,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Input,
  Loader,
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/ui";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  PR_STATUS_VISUAL,
  type PrStatusHue,
  type WorkspacePrStatus,
} from "@/lib/pr-status";
import { prToneIconStyles } from "./pr-status.styles";
import type { SourceControlStatusItem } from "@/lib/source-control-status";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { transition } from "@/components/aui/recipes/transition";
import { sx } from "@/components/aui/utils/stylex";
import { hostSurface } from "@/components/ui/host-surface.styles";
import {
  changesStyles,
  checkToneStyles,
  scmActionToneStyles,
  scmStatusToneStyles,
  scmSummaryToneStyles,
} from "./workspace-changes.styles";
import {
  type TurnVerificationResult,
  type TurnVerificationStatus,
  describeTurnVerification,
} from "@/lib/workspace-scripts";
import type { TurnIntentComplianceResult } from "@/lib/source-control-review";
import type {
  GitHubPrFile,
  GitHubPrReviewDetail,
} from "@/lib/github-pr-review";
import { VerificationStatusIcon } from "./VerificationStatusIcon";
import { SourceControlReviewsPanel } from "./SourceControlReviewsPanel";
import { WorkspaceFileIcon } from "./explorer-entry-icon";
import type {
  SourceControlItemViewModel,
  SourceControlSection,
  SourceControlSummary,
} from "./editor-panel.utils";
import type { Tone } from "@/components/aui/utils/tone";

type SourceControlPanelView = "changes" | "history" | "checks";
type SourceControlPanelMode = "workspace" | "reviews";

/**
 * Pre-merge roll-up data that is not already carried by the panel's other
 * props (verification + intent live in their own props). Computed by the parent
 * from workspace information + cached PR status.
 */
export interface WorkspaceChecksViewModel {
  prStatus: WorkspacePrStatus;
  pr: { number: number; title: string; url: string } | null;
  openTodoCount: number;
  totalTodoCount: number;
  openTodos: string[];
}

type ChecksTone = Extract<Tone, "success" | "warning" | "danger" | "neutral">;

/** Collapse a verification/intent status into the local check tone. */
function statusToChecksTone(status: TurnVerificationStatus): ChecksTone {
  if (status === "pass") return "success";
  if (status === "warn") return "warning";
  return "danger";
}

/** Collapse a GitHub PR tone into the local check tone. */
function prToneToChecksTone(tone: PrStatusHue): ChecksTone {
  if (tone === "open" || tone === "done") return "success";
  if (tone === "attention") return "warning";
  if (tone === "danger" || tone === "closed") return "danger";
  return "neutral";
}

function ChecksSection(args: {
  icon: ReactNode;
  title: string;
  summary: string;
  tone: ChecksTone;
  children?: ReactNode;
}) {
  return (
    <section className={sx(changesStyles.checksSection)}>
      <div className={sx(changesStyles.checksHead)}>
        <span
          className={sx(changesStyles.checksIcon, checkToneStyles[args.tone])}
        >
          {args.icon}
        </span>
        <p className={sx(changesStyles.checksTitle)}>{args.title}</p>
        <span
          className={sx(changesStyles.checksSummary, checkToneStyles[args.tone])}
        >
          {args.summary}
        </span>
      </div>
      {args.children}
    </section>
  );
}

function ChecksTabContent(props: {
  checks: WorkspaceChecksViewModel;
  verification?: TurnVerificationResult | null;
  intentCompliance?: TurnIntentComplianceResult | null;
  sourceControlSummary: SourceControlSummary;
  sourceBranch: string;
  changedCount: number;
  onSelectDiff: (path: string, oldPath?: string) => Promise<void>;
  onFixVerificationWithAgent?: (args?: { scriptId?: string }) => void;
}) {
  const { t: tI18n } = useTranslation(["workspace", "sourceControl"]);
  const verification = props.verification ?? null;
  const intent = props.intentCompliance ?? null;
  const { stagedCount, workingTreeCount, conflictCount } =
    props.sourceControlSummary;
  const { openTodoCount, totalTodoCount, openTodos } = props.checks;
  const prVisual = PR_STATUS_VISUAL[props.checks.prStatus];

  const verificationSummary = !verification
    ? tI18n("workspace:workspaceChangesPanel.notRun")
    : verification.status === "pass"
      ? tI18n("workspace:workspaceChangesPanel.passed")
      : `${verification.failures.length} ${verification.status === "fail" ? "failing" : "warnings"}`;
  const intentSummary = !intent
    ? tI18n("workspace:workspaceChangesPanel.notRun")
    : intent.findings.length === 0
      ? tI18n("workspace:workspaceChangesPanel.consistent")
      : tI18n("workspace:workspaceChangesPanel.valueToReview", { intentfindingsCount: intent.findings.length });
  const treeTone: ChecksTone =
    conflictCount > 0 ? "danger" : props.changedCount > 0 ? "neutral" : "success";
  const treeSummary =
    conflictCount > 0
      ? `${conflictCount} conflict${conflictCount === 1 ? "" : "s"}`
      : props.changedCount > 0
        ? `${props.changedCount} changed`
        : tI18n("workspace:workspaceChangesPanel.clean");

  return (
    <div className={sx(changesStyles.checks)}>
      <ChecksSection
        icon={<GitPullRequest className={sx(changesStyles.glyphMd)} />}
        title={tI18n("workspace:workspaceChangesPanel.pullRequest")}
        summary={prVisual.label}
        tone={prToneToChecksTone(prVisual.tone)}
      >
        {props.checks.pr ? (
          <p className={sx(changesStyles.checksLine)}>
            <span
              className={sx(
                changesStyles.checksStrong,
                prToneIconStyles[prVisual.tone],
              )}
            >
              #{props.checks.pr.number}
            </span>{" "}
            {props.checks.pr.title}
          </p>
        ) : (
          <p className={sx(changesStyles.checksLine)}>
            {tI18n("workspace:workspaceChangesPanel.noPullRequestLinkedToThisBranch")}</p>
        )}
      </ChecksSection>

      <ChecksSection
        icon={<ListChecks className={sx(changesStyles.glyphMd)} />}
        title={tI18n("workspace:workspaceChangesPanel.verification")}
        summary={verificationSummary}
        tone={
          verification ? statusToChecksTone(verification.status) : "neutral"
        }
      >
        {verification && verification.failures.length > 0 ? (
          <div className={sx(changesStyles.checksStack)}>
            {props.onFixVerificationWithAgent ? (
              <Button
                type="button"
                size="xs"
                variant="outline"
                xstyle={changesStyles.fixAllButton}
                onClick={() => props.onFixVerificationWithAgent?.()}
                title={tI18n("workspace:workspaceChangesPanel.sendTheseFailuresToTheAgentAs")}
              >
                <Wrench className={sx(changesStyles.glyphXs)} />
                {verification.failures.length > 1
                  ? tI18n("workspace:workspaceChangesPanel.fixAllWithAgent")
                  : tI18n("workspace:workspaceChangesPanel.fixWithAgent")}
              </Button>
            ) : null}
            <ul className={sx(changesStyles.checksStack)}>
              {verification.failures.map((failure, index) => (
                <li
                  key={`${failure.scriptId}-${index}`}
                  className={sx(changesStyles.failureItem)}
                >
                  <div className={sx(changesStyles.failureHead)}>
                    <span
                      className={sx(
                        changesStyles.failureTag,
                        failure.blocking
                          ? changesStyles.failureTagBlocking
                          : changesStyles.failureTagWarn,
                      )}
                    >
                      {failure.blocking ? tI18n("workspace:workspaceChangesPanel.blocking") : tI18n("workspace:workspaceChangesPanel.warn")}
                    </span>
                    <span className={sx(changesStyles.truncate)}>
                      {failure.scriptId}
                    </span>
                    {props.onFixVerificationWithAgent &&
                    verification.failures.length > 1 ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        xstyle={changesStyles.fixOneButton}
                        onClick={() =>
                          props.onFixVerificationWithAgent?.({
                            scriptId: failure.scriptId,
                          })
                        }
                        title={tI18n("workspace:workspaceChangesPanel.sendOnlyValueToTheAgent", { value1: failure.scriptId })}
                      >
                        <Wrench className={sx(changesStyles.glyphXs)} />
                        {tI18n("workspace:workspaceChangesPanel.fix")}</Button>
                    ) : null}
                  </div>
                  <p className={sx(changesStyles.failureMessage)}>
                    {failure.message}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </ChecksSection>

      <ChecksSection
        icon={<Crosshair className={sx(changesStyles.glyphMd)} />}
        title={tI18n("workspace:workspaceChangesPanel.intentGuard")}
        summary={intentSummary}
        tone={intent ? statusToChecksTone(intent.status) : "neutral"}
      >
        {intent && intent.findings.length > 0 ? (
          <ul className={sx(changesStyles.checksList)}>
            {intent.findings.map((finding, index) => (
              <li key={`${finding.file}-${index}`}>
                <AuiButton
                  layout="host"
                  type="button"
                  xstyle={[
                    changesStyles.findingButton,
                    changesStyles.findingButtonInline,
                  ]}
                  onClick={() => void props.onSelectDiff(finding.file)}
                  title={tI18n("workspace:workspaceChangesPanel.openValue", { value1: finding.file })}
                >
                  <span className={sx(changesStyles.findingHead)}>
                    <span className={sx(changesStyles.findingSeverity)}>
                      {tI18n(`sourceControl:findingKinds.${finding.severity}`)}
                    </span>
                    <span className={sx(changesStyles.truncate)}>
                      {finding.file}
                      {typeof finding.line === "number"
                        ? `:${finding.line}`
                        : ""}
                    </span>
                  </span>
                  <span className={sx(changesStyles.findingMessage)}>
                    {finding.message}
                  </span>
                </AuiButton>
              </li>
            ))}
          </ul>
        ) : null}
      </ChecksSection>

      <ChecksSection
        icon={<GitBranch className={sx(changesStyles.glyphMd)} />}
        title={tI18n("workspace:workspaceChangesPanel.workingTree")}
        summary={treeSummary}
        tone={treeTone}
      >
        <p className={sx(changesStyles.checksLine)}>
          <span className={sx(changesStyles.checksStrong)}>
            {props.sourceBranch}
          </span>
          {" · "}
          {stagedCount} {tI18n("workspace:workspaceChangesPanel.staged")}{workingTreeCount} {tI18n("workspace:workspaceChangesPanel.workingTree2")}{conflictCount > 0 ? tI18n("workspace:workspaceChangesPanel.valueConflicts", { conflictCount: conflictCount }) : ""}
        </p>
      </ChecksSection>

      <ChecksSection
        icon={<ClipboardList className={sx(changesStyles.glyphMd)} />}
        title={tI18n("workspace:workspaceChangesPanel.todos")}
        summary={
          totalTodoCount === 0
            ? tI18n("workspace:workspaceChangesPanel.none")
            : `${openTodoCount} open / ${totalTodoCount}`
        }
        tone={openTodoCount > 0 ? "warning" : "success"}
      >
        {openTodos.length > 0 ? (
          <ul className={sx(changesStyles.checksTodoList)}>
            {openTodos.slice(0, 6).map((text, index) => (
              <li key={`${index}-${text}`} className={sx(changesStyles.checksTodoRow)}>
                <span className={sx(changesStyles.checksTodoDot)} />
                <span className={sx(changesStyles.truncate)}>{text}</span>
              </li>
            ))}
            {openTodos.length > 6 ? (
              <li className={sx(changesStyles.checksTodoMore)}>
                +{openTodos.length - 6} {tI18n("workspace:workspaceChangesPanel.more")}</li>
            ) : null}
          </ul>
        ) : null}
      </ChecksSection>
    </div>
  );
}

interface SourceControlHistoryEntry {
  hash: string;
  relativeDate: string;
  subject: string;
}

const AUTO_REFRESH_OPTIONS: Array<{ seconds: number; label: string }> = [
  { seconds: 0, get label() { return i18n.t("workspace:workspaceChangesPanel.off"); } },
  { seconds: 5, get label() { return i18n.t("workspace:workspaceChangesPanel.every5Seconds"); } },
  { seconds: 10, get label() { return i18n.t("workspace:workspaceChangesPanel.every10Seconds"); } },
  { seconds: 30, get label() { return i18n.t("workspace:workspaceChangesPanel.every30Seconds"); } },
  { seconds: 60, get label() { return i18n.t("workspace:workspaceChangesPanel.everyMinute"); } },
];

function formatAutoRefreshShortLabel(seconds: number) {
  if (seconds <= 0) return i18n.t("workspace:workspaceChangesPanel.off");
  return formatDuration(seconds * 1_000);
}

function formatRecentCommitCount(count: number) {
  return i18n.t("workspace:workspaceChangesPanel.valueRecentCommitvalue", { count });
}

function SourceControlActionButton(args: {
  disabled?: boolean;
  icon: ReactNode;
  label: string;
  onClick: () => void;
  tone?: Extract<Tone, "neutral" | "danger" | "success">;
}) {
  return (
    <Tooltip content={args.label}>
      <Button
        type="button"
        size="icon-xs"
        variant="ghost"
        aria-label={args.label}
        xstyle={[
          changesStyles.rowActionButton,
          transition.colors,
          scmActionToneStyles[args.tone ?? "neutral"],
        ]}
        disabled={args.disabled}
        onClick={args.onClick}
      >
        {args.icon}
      </Button>
    </Tooltip>
  );
}

function SourceControlRow(args: {
  isScmBusy: boolean;
  item: SourceControlItemViewModel;
  onCopyPath: (path: string) => void;
  onDiscard: (item: SourceControlStatusItem) => void;
  onOpenDiff: (path: string, oldPath?: string) => void;
  onStage: (item: SourceControlStatusItem) => void;
  onUnstage: (item: SourceControlStatusItem) => void;
}) {
  const { t: tI18n } = useTranslation(["workspace"]);
  const statusTone = args.item.isConflict
    ? "conflict"
    : args.item.hasMixedChanges || args.item.hasUnstagedChanges
      ? "unstaged"
      : args.item.hasStagedChanges
        ? "staged"
        : "none";

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <div className={sx(changesStyles.fileRow, transition.colors)} />
        }
      >
        <AuiButton
          layout="host"
          type="button"
          // `fileRow` owns the wash. Without `inertChrome` AUI's host-layout
          // trigger recipe washed the copy column a second time, so the row
          // hovered to double opacity behind the file name only.
          xstyle={[
            changesStyles.fileOpen,
            focusRing.ring,
            hostSurface.inertChrome,
          ]}
          onClick={() => args.onOpenDiff(args.item.item.path, args.item.item.oldPath)}
        >
          <WorkspaceFileIcon fileName={args.item.fileName} />
          <div className={sx(changesStyles.fileBody)}>
            <div className={sx(changesStyles.fileTitleRow)}>
              <span className={sx(changesStyles.fileName)}>
                {args.item.fileName}
              </span>
              {args.item.hasMixedChanges ? (
                <Badge
                  variant="outline"
                  className={sx(changesStyles.fileBadge)}
                >
                  {tI18n("workspace:workspaceChangesPanel.partial")}</Badge>
              ) : null}
              {args.item.isUntracked ? (
                <Badge
                  variant="outline"
                  className={sx(changesStyles.fileBadge)}
                >
                  {tI18n("workspace:workspaceChangesPanel.new")}</Badge>
              ) : null}
              {args.item.verificationStatus ? (
                <VerificationStatusIcon
                  status={args.item.verificationStatus}
                  className={sx(changesStyles.fileVerification)}
                />
              ) : null}
            </div>
            <p className={sx(changesStyles.filePath)}>{args.item.pathDetail}</p>
          </div>
        </AuiButton>

        <div className={sx(changesStyles.fileTail)}>
          <span
            className={sx(
              changesStyles.fileCode,
              scmStatusToneStyles[statusTone],
            )}
          >
            {args.item.displayCode}
          </span>
          <div className={sx(changesStyles.fileActions)}>
            {args.item.canStage ? (
              <SourceControlActionButton
                label={tI18n("workspace:workspaceChangesPanel.stage")}
                disabled={args.isScmBusy}
                icon={<Plus className={sx(changesStyles.glyphSm)} />}
                onClick={() => args.onStage(args.item.item)}
                tone="success"
              />
            ) : null}
            {args.item.canUnstage ? (
              <SourceControlActionButton
                label={tI18n("workspace:workspaceChangesPanel.unstage")}
                disabled={args.isScmBusy}
                icon={<Minus className={sx(changesStyles.glyphSm)} />}
                onClick={() => args.onUnstage(args.item.item)}
                tone="neutral"
              />
            ) : null}
            {args.item.canDiscard ? (
              <SourceControlActionButton
                label={tI18n("workspace:workspaceChangesPanel.discard")}
                disabled={args.isScmBusy}
                icon={<RotateCcw className={sx(changesStyles.glyphSm)} />}
                onClick={() => args.onDiscard(args.item.item)}
                tone="danger"
              />
            ) : null}
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className={sx(changesStyles.contextMenu)}>
        <ContextMenuItem onSelect={() => args.onOpenDiff(args.item.item.path, args.item.item.oldPath)}>
          <File className={sx(changesStyles.glyphMd)} />
          {tI18n("workspace:workspaceChangesPanel.openChanges")}</ContextMenuItem>
        {args.item.canStage || args.item.canUnstage || args.item.canDiscard ? (
          <ContextMenuSeparator />
        ) : null}
        {args.item.canStage ? (
          <ContextMenuItem
            disabled={args.isScmBusy}
            onSelect={() => args.onStage(args.item.item)}
          >
            <Plus className={sx(changesStyles.glyphMd)} />
            {tI18n("workspace:workspaceChangesPanel.stage")}</ContextMenuItem>
        ) : null}
        {args.item.canUnstage ? (
          <ContextMenuItem
            disabled={args.isScmBusy}
            onSelect={() => args.onUnstage(args.item.item)}
          >
            <Minus className={sx(changesStyles.glyphMd)} />
            {tI18n("workspace:workspaceChangesPanel.unstage")}</ContextMenuItem>
        ) : null}
        {args.item.canDiscard ? (
          <ContextMenuItem
            variant="destructive"
            disabled={args.isScmBusy}
            onSelect={() => args.onDiscard(args.item.item)}
          >
            <RotateCcw className={sx(changesStyles.glyphMd)} />
            {tI18n("workspace:workspaceChangesPanel.discard")}</ContextMenuItem>
        ) : null}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => args.onCopyPath(args.item.pathLabel)}>
          <Copy className={sx(changesStyles.glyphMd)} />
          {tI18n("workspace:workspaceChangesPanel.copyPath")}</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function SourceControlHistoryRow(args: {
  isLast: boolean;
  item: SourceControlHistoryEntry;
}) {
  return (
    <div className={sx(changesStyles.historyRow, transition.colors)}>
      <div className={sx(changesStyles.historyRail)}>
        <span className={sx(changesStyles.historyNode)} />
        {!args.isLast ? (
          <span className={sx(changesStyles.historyThread)} />
        ) : null}
      </div>
      <div className={sx(changesStyles.historyContent)}>
        <div className={sx(changesStyles.historyLead)}>
          <div className={sx(changesStyles.fileBody)}>
            <p className={sx(changesStyles.historySubject)}>
              {args.item.subject}
            </p>
            <div className={sx(changesStyles.historyMeta)}>
              <span className={sx(changesStyles.historyHash)}>
                {args.item.hash}
              </span>
              <span className={sx(changesStyles.historyDot)} />
              <span>{args.item.relativeDate}</span>
            </div>
          </div>
          <GitCommitHorizontal
            className={sx(changesStyles.historyCommitIcon)}
          />
        </div>
      </div>
    </div>
  );
}

export function WorkspaceChangesPanel(props: {
  sourceBranch: string;
  filteredScmItems: SourceControlStatusItem[];
  sourceControlSummary: SourceControlSummary;
  sourceControlHint: string;
  isScmBusy: boolean;
  commitMessage: string;
  onCommitMessageChange: (value: string) => void;
  canCommitStagedChanges: boolean;
  canUnstageAnyChanges: boolean;
  onCommit: () => Promise<void>;
  onStageAll: () => Promise<void>;
  onUnstageAll: () => Promise<void>;
  hasConflicts: boolean;
  sourceError: string;
  sourceControlSections: SourceControlSection[];
  onCopySourceControlPath: (path: string) => Promise<void>;
  onSelectDiff: (path: string, oldPath?: string) => Promise<void>;
  onStageAction: (args: {
    action: "stage" | "unstage";
    item: SourceControlStatusItem;
  }) => Promise<void>;
  onDiscardChange: (item: SourceControlStatusItem) => Promise<void>;
  sourceHistory: SourceControlHistoryEntry[];
  onRefresh: () => Promise<void>;
  autoRefreshSeconds: number;
  onAutoRefreshSecondsChange: (seconds: number) => void;
  verification?: TurnVerificationResult | null;
  intentCompliance?: TurnIntentComplianceResult | null;
  /**
   * Forward failing verification checks back to the agent as the next turn.
   * Omit a `scriptId` to fix every failure; pass one to fix a single check.
   * When absent, the fix actions are hidden.
   */
  onFixVerificationWithAgent?: (args?: { scriptId?: string }) => void;
  /** Pre-merge roll-up data for the Checks tab. When absent, the tab is hidden. */
  checks?: WorkspaceChecksViewModel | null;
  reviewCwd?: string;
  onOpenPrDiff: (args: {
    detail: GitHubPrReviewDetail;
    file: GitHubPrFile;
  }) => Promise<void>;
}) {
  const { t: tI18n } = useTranslation(["workspace", "sourceControl"]);
  const [mode, setMode] = useState<SourceControlPanelMode>("workspace");
  const [view, setView] = useState<SourceControlPanelView>("changes");
  const verificationFailureCount = props.verification?.failures.length ?? 0;
  const showChecksTab = Boolean(props.checks);
  // Count the actionable, merge-blocking signals surfaced on the Checks tab.
  const checksAttentionCount =
    (props.verification && props.verification.status !== "pass"
      ? props.verification.failures.length
      : 0) +
    (props.intentCompliance?.findings.length ?? 0) +
    props.sourceControlSummary.conflictCount;
  const showStageAll = props.sourceControlSummary.workingTreeCount > 0;
  const showUnstageAll = props.canUnstageAnyChanges;
  const showComposer =
    props.filteredScmItems.length > 0 || props.commitMessage.trim().length > 0;
  const summaryLabels = [
    props.sourceControlSummary.stagedCount > 0
      ? {
          tone: "staged" as const,
          text: tI18n("workspace:workspaceChangesPanel.stagedValue", { value1: props.sourceControlSummary.stagedCount }),
        }
      : null,
    props.sourceControlSummary.workingTreeCount > 0
      ? {
          tone: "workingTree" as const,
          text: tI18n("workspace:workspaceChangesPanel.workingTreeValue", { value1: props.sourceControlSummary.workingTreeCount }),
        }
      : null,
    props.sourceControlSummary.conflictCount > 0
      ? {
          tone: "conflicts" as const,
          text: tI18n("workspace:workspaceChangesPanel.conflictsValue", { value1: props.sourceControlSummary.conflictCount }),
        }
      : null,
  ].filter(Boolean) as Array<{
    tone: keyof typeof scmSummaryToneStyles;
    text: string;
  }>;

  return (
    <Tabs
      value={mode}
      onValueChange={(nextValue) =>
        setMode(nextValue as SourceControlPanelMode)
      }
      // The rail is ~300px. On the default `sm` rung these two labels plus
      // their glyphs measure 220px of a 234px track, and the strip beneath
      // overflows outright; `xs` is the rung meant for this embedding (24px
      // trigger, Caption label).
      size="xs"
      className={sx(changesStyles.shell)}
    >
      <div className={sx(changesStyles.modeBar)}>
        <TabsList xstyle={changesStyles.tabList}>
          <TabsTrigger
            value="workspace"
            xstyle={changesStyles.tabWide}
          >
            <GitBranch className={sx(changesStyles.glyphSm)} />
            {tI18n("workspace:workspaceChangesPanel.workspace")}</TabsTrigger>
          <TabsTrigger value="reviews" xstyle={changesStyles.tabWide}>
            <GitPullRequest className={sx(changesStyles.glyphSm)} />
            {tI18n("workspace:workspaceChangesPanel.reviews")}</TabsTrigger>
        </TabsList>
      </div>

      <TabsContent value="reviews" xstyle={changesStyles.pane}>
        <SourceControlReviewsPanel
          cwd={props.reviewCwd}
          onOpenDiff={props.onOpenPrDiff}
        />
      </TabsContent>

      <TabsContent value="workspace" xstyle={changesStyles.pane}>
        <Tabs
          value={view}
          onValueChange={(nextValue) =>
            setView(nextValue as SourceControlPanelView)
          }
          // `line`, matching the Reviews detail tabs: three counted labels plus
          // two actions cannot fit a 300px rail as an enclosed pill track.
          variant="line"
          // Same rail, same rung as the mode strip above it. Three counted
          // labels measured 251px on `sm` inside a 234px track.
          size="xs"
          className={sx(changesStyles.shell)}
        >
          <div className={sx(changesStyles.viewBar)}>
            <TabsList xstyle={changesStyles.tabListInline}>
              <TabsTrigger value="changes" xstyle={changesStyles.tab}>
                <span>{tI18n("workspace:workspaceChangesPanel.changes")}</span>
                <span className={sx(changesStyles.tabCount)}>
                  {props.filteredScmItems.length}
                </span>
              </TabsTrigger>
              <TabsTrigger value="history" xstyle={changesStyles.tab}>
                <span>{tI18n("workspace:workspaceChangesPanel.history")}</span>
                <span className={sx(changesStyles.tabCount)}>
                  {props.sourceHistory.length}
                </span>
              </TabsTrigger>
              {showChecksTab ? (
                <TabsTrigger value="checks" xstyle={changesStyles.tab}>
                  <span>{tI18n("workspace:workspaceChangesPanel.checks")}</span>
                  {checksAttentionCount > 0 ? (
                    <span className={sx(changesStyles.tabAlert)}>
                      {checksAttentionCount}
                    </span>
                  ) : null}
                </TabsTrigger>
              ) : null}
            </TabsList>
            {props.verification ? (
              props.verification.failures.length > 0 ? (
                <Popover>
                  <PopoverTrigger
                    render={
                      <AuiButton
                        layout="host"
                        type="button"
                        xstyle={[
                          changesStyles.statusChip,
                          changesStyles.statusChipPressable,
                          transition.colors,
                          checkToneStyles[
                            statusToChecksTone(props.verification.status)
                          ],
                        ]}
                        aria-label={describeTurnVerification(
                          props.verification,
                        )}
                      />
                    }
                  >
                    <VerificationStatusIcon
                      status={props.verification.status}
                    />
                    <span>{props.verification.failures.length}</span>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    // The header rule and the row hovers are full bleed, so
                    // the surface is asked for edge to edge instead of having
                    // its padding zeroed from `className` (where the reset
                    // lost to the surface's own padding). One gutter,
                    // `space12`, paid by the header and the rows.
                    density="flush"
                    xstyle={changesStyles.popover}
                  >
                    <PopoverHeader className={sx(changesStyles.popoverHeader)}>
                      <div className={sx(changesStyles.popoverHeaderRow)}>
                        <PopoverTitle
                          className={sx(changesStyles.popoverTitle)}
                        >
                          {tI18n("workspace:workspaceChangesPanel.verification")}</PopoverTitle>
                        {props.onFixVerificationWithAgent ? (
                          <Button
                            type="button"
                            size="xs"
                            variant="outline"
                            xstyle={changesStyles.fixAllButton}
                            onClick={() => props.onFixVerificationWithAgent?.()}
                            title={tI18n("workspace:workspaceChangesPanel.sendTheseFailuresToTheAgentAs")}
                          >
                            <Wrench className={sx(changesStyles.glyphXs)} />
                            {verificationFailureCount > 1
                              ? tI18n("workspace:workspaceChangesPanel.fixAllWithAgent")
                              : tI18n("workspace:workspaceChangesPanel.fixWithAgent")}
                          </Button>
                        ) : null}
                      </div>
                      <p className={sx(changesStyles.popoverHint)}>
                        {describeTurnVerification(props.verification)}
                      </p>
                    </PopoverHeader>
                    <ul className={sx(changesStyles.popoverList)}>
                      {props.verification.failures.map((failure, index) => (
                        <li
                          key={`${failure.scriptId}-${index}`}
                          className={sx(changesStyles.popoverItem)}
                        >
                          <div className={sx(changesStyles.failureHead)}>
                            <span
                              className={sx(
                                changesStyles.failureTag,
                                failure.blocking
                                  ? changesStyles.failureTagBlocking
                                  : changesStyles.failureTagWarn,
                              )}
                            >
                              {failure.blocking ? tI18n("workspace:workspaceChangesPanel.blocking") : tI18n("workspace:workspaceChangesPanel.warn")}
                            </span>
                            <span className={sx(changesStyles.truncate)}>
                              {failure.scriptId}
                            </span>
                            {props.onFixVerificationWithAgent &&
                            verificationFailureCount > 1 ? (
                              <Button
                                type="button"
                                size="xs"
                                variant="ghost"
                                xstyle={changesStyles.fixOneButton}
                                onClick={() =>
                                  props.onFixVerificationWithAgent?.({
                                    scriptId: failure.scriptId,
                                  })
                                }
                                title={tI18n("workspace:workspaceChangesPanel.sendOnlyValueToTheAgent", { value1: failure.scriptId })}
                              >
                                <Wrench className={sx(changesStyles.glyphXs)} />
                                {tI18n("workspace:workspaceChangesPanel.fix")}</Button>
                            ) : null}
                          </div>
                          <p className={sx(changesStyles.failureMessage)}>
                            {failure.message}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </PopoverContent>
                </Popover>
              ) : (
                <div
                  className={sx(
                    changesStyles.statusChip,
                    checkToneStyles[
                      statusToChecksTone(props.verification.status)
                    ],
                  )}
                  title={describeTurnVerification(props.verification)}
                >
                  <VerificationStatusIcon status={props.verification.status} />
                </div>
              )
            ) : null}
            {props.intentCompliance ? (
              props.intentCompliance.findings.length > 0 ? (
                <Popover>
                  <PopoverTrigger
                    render={
                      <AuiButton
                        layout="host"
                        type="button"
                        xstyle={[
                          changesStyles.statusChip,
                          changesStyles.statusChipPressable,
                          transition.colors,
                          checkToneStyles[
                            statusToChecksTone(props.intentCompliance.status)
                          ],
                        ]}
                        aria-label={tI18n("workspace:workspaceChangesPanel.intentGuardValuePossibleIssuevalueVsThe", { count: props.intentCompliance.findings.length })}
                      />
                    }
                  >
                    <Crosshair className={sx(changesStyles.glyphSm)} />
                    <span>{props.intentCompliance.findings.length}</span>
                  </PopoverTrigger>
                  <PopoverContent
                    align="end"
                    // The header rule and the row hovers are full bleed, so
                    // the surface is asked for edge to edge instead of having
                    // its padding zeroed from `className` (where the reset
                    // lost to the surface's own padding). One gutter,
                    // `space12`, paid by the header and the rows.
                    density="flush"
                    xstyle={changesStyles.popover}
                  >
                    <PopoverHeader className={sx(changesStyles.popoverHeader)}>
                      <PopoverTitle className={sx(changesStyles.popoverTitle)}>
                        {tI18n("workspace:workspaceChangesPanel.intentGuard")}</PopoverTitle>
                      <p className={sx(changesStyles.popoverHint)}>
                        {tI18n("workspace:workspaceChangesPanel.possibleDeviationsFromThePinnedIntentClick")}</p>
                    </PopoverHeader>
                    <ul className={sx(changesStyles.popoverList)}>
                      {props.intentCompliance.findings.map((finding, index) => (
                        <li key={`${finding.file}-${index}`}>
                          <AuiButton
                            layout="host"
                            type="button"
                            xstyle={changesStyles.findingButton}
                            onClick={() =>
                              void props.onSelectDiff(finding.file)
                            }
                            title={tI18n("workspace:workspaceChangesPanel.openValue", { value1: finding.file })}
                          >
                            <span className={sx(changesStyles.findingHead)}>
                              <span
                                className={sx(changesStyles.findingSeverity)}
                              >
                                {tI18n(`sourceControl:findingKinds.${finding.severity}`)}
                              </span>
                              <span className={sx(changesStyles.truncate)}>
                                {finding.file}
                                {typeof finding.line === "number"
                                  ? `:${finding.line}`
                                  : ""}
                              </span>
                            </span>
                            <span className={sx(changesStyles.findingMessage)}>
                              {finding.message}
                            </span>
                          </AuiButton>
                        </li>
                      ))}
                    </ul>
                  </PopoverContent>
                </Popover>
              ) : (
                <div
                  className={sx(
                    changesStyles.statusChip,
                    checkToneStyles[
                      statusToChecksTone(props.intentCompliance.status)
                    ],
                  )}
                  title={tI18n("workspace:workspaceChangesPanel.intentGuardConsistentWithThePinnedIntent")}
                >
                  <Crosshair className={sx(changesStyles.glyphSm)} />
                </div>
              )
            ) : null}
            <div className={sx(changesStyles.toolbar)}>
              <Tooltip content={tI18n("workspace:workspaceChangesPanel.refresh")}>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={tI18n("workspace:workspaceChangesPanel.refreshSourceControl")}
                  xstyle={changesStyles.refreshButton}
                  disabled={props.isScmBusy}
                  onClick={() => void props.onRefresh()}
                >
                  <RefreshCw
                    className={sx(
                      changesStyles.glyphSm,
                      props.isScmBusy && changesStyles.spinning,
                    )}
                  />
                </Button>
              </Tooltip>
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      aria-label={tI18n("workspace:workspaceChangesPanel.autoRefreshOptions")}
                      title={
                        props.autoRefreshSeconds > 0
                          ? tI18n("workspace:workspaceChangesPanel.autoRefreshValue", { value1: formatAutoRefreshShortLabel(props.autoRefreshSeconds) })
                          : tI18n("workspace:workspaceChangesPanel.autoRefreshOff")
                      }
                      xstyle={[
                        changesStyles.autoRefreshButton,
                        props.autoRefreshSeconds > 0 &&
                          changesStyles.autoRefreshButtonOn,
                      ]}
                    />
                  }
                >
                  <Timer className={sx(changesStyles.glyphSm)} />
                  <span className={sx(changesStyles.autoRefreshLabel)}>
                    {formatAutoRefreshShortLabel(props.autoRefreshSeconds)}
                  </span>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  xstyle={changesStyles.autoRefreshMenu}
                >
                  <DropdownMenuLabel
                    className={sx(changesStyles.autoRefreshMenuLabel)}
                  >
                    {tI18n("workspace:workspaceChangesPanel.autoRefresh")}</DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  {AUTO_REFRESH_OPTIONS.map((option) => {
                    const isActive =
                      option.seconds === props.autoRefreshSeconds;
                    return (
                      <DropdownMenuItem
                        key={option.seconds}
                        onSelect={() =>
                          props.onAutoRefreshSecondsChange(option.seconds)
                        }
                        className={sx(changesStyles.autoRefreshItem)}
                      >
                        <span>{option.label}</span>
                        {isActive ? (
                          <Check className={sx(changesStyles.autoRefreshCheck)} />
                        ) : null}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          <TabsContent
            value="changes"
            xstyle={changesStyles.paneScroll}
          >
            <div className={sx(changesStyles.changesBody)}>
              <section className={sx(changesStyles.summarySection)}>
                <div className={sx(changesStyles.summaryHead)}>
                  <div className={sx(changesStyles.summaryLead)}>
                    <Badge
                      variant="outline"
                      className={sx(changesStyles.branchBadge)}
                    >
                      <GitBranch className={sx(changesStyles.branchIcon)} />
                      <span className={sx(changesStyles.truncate)}>
                        {props.sourceBranch}
                      </span>
                    </Badge>
                    <p className={sx(changesStyles.summaryCount)}>
                      {tI18n("workspace:workspaceChangesPanel.changedFileCount", { count: props.filteredScmItems.length })}</p>
                  </div>
                  {props.isScmBusy ? (
                    <Loader
                      aria-hidden
                      className={sx(changesStyles.busyLoader)}
                      size="xs"
                      variant="scan"
                    />
                  ) : null}
                </div>

                {summaryLabels.length > 0 ? (
                  <div className={sx(changesStyles.summaryLabels)}>
                    {summaryLabels.map((item) => (
                      <span
                        key={item.text}
                        className={sx(scmSummaryToneStyles[item.tone])}
                      >
                        {item.text}
                      </span>
                    ))}
                  </div>
                ) : null}

                <p className={sx(changesStyles.summaryHint)}>
                  {props.sourceControlHint}
                </p>

                {showComposer ? (
                  <div className={sx(changesStyles.composer)}>
                    <div className={sx(changesStyles.composerRow)}>
                      <Input
                        xstyle={changesStyles.composerInput}
                        placeholder={tI18n("workspace:workspaceChangesPanel.commitStagedChangesOnValue", { value1: props.sourceBranch })}
                        value={props.commitMessage}
                        onChange={(event) =>
                          props.onCommitMessageChange(event.target.value)
                        }
                        onKeyDown={(event) => {
                          if (
                            (event.metaKey || event.ctrlKey) &&
                            event.key === "Enter" &&
                            props.commitMessage.trim() &&
                            props.canCommitStagedChanges &&
                            !props.isScmBusy
                          ) {
                            event.preventDefault();
                            void props.onCommit();
                          }
                        }}
                        disabled={props.isScmBusy}
                      />
                      <Button
                        size="sm"
                        xstyle={changesStyles.commitButton}
                        disabled={
                          props.isScmBusy ||
                          !props.commitMessage.trim() ||
                          !props.canCommitStagedChanges
                        }
                        onClick={() => void props.onCommit()}
                      >
                        {tI18n("workspace:workspaceChangesPanel.commit")}</Button>
                    </div>
                    {showStageAll || showUnstageAll ? (
                      <div className={sx(changesStyles.bulkRow)}>
                        {showStageAll ? (
                          <Button
                            size="sm"
                            variant="outline"
                            xstyle={changesStyles.bulkButton}
                            disabled={props.isScmBusy}
                            onClick={() => void props.onStageAll()}
                          >
                            {tI18n("workspace:workspaceChangesPanel.stageAll")}</Button>
                        ) : null}
                        {showUnstageAll ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            xstyle={changesStyles.bulkButton}
                            disabled={props.isScmBusy}
                            onClick={() => void props.onUnstageAll()}
                          >
                            {tI18n("workspace:workspaceChangesPanel.unstageAll")}</Button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </section>

              <div className={sx(changesStyles.sections)}>
                {props.hasConflicts ? (
                  <div className={sx(changesStyles.conflictNotice)}>
                    {tI18n("workspace:workspaceChangesPanel.conflictDetectedResolveStageOrDiscardThe")}</div>
                ) : null}
                {props.sourceError ? (
                  <div className={sx(changesStyles.errorNotice)}>
                    {props.sourceError}
                  </div>
                ) : null}
                {!props.sourceError && props.filteredScmItems.length === 0 ? (
                  <div className={sx(changesStyles.emptyNotice)}>
                    <p className={sx(changesStyles.emptyNoticeText)}>
                      {tI18n("workspace:workspaceChangesPanel.noLocalChanges")}</p>
                  </div>
                ) : null}
                {props.sourceControlSections.map((section) => (
                  <section key={section.id} className={sx(changesStyles.section)}>
                    <div className={sx(changesStyles.sectionHead)}>
                      <p className={sx(changesStyles.sectionTitle)}>
                        {section.title}
                      </p>
                      <Badge
                        variant={section.badgeVariant}
                        className={sx(changesStyles.sectionBadge)}
                      >
                        {section.items.length}
                      </Badge>
                    </div>
                    <div className={sx(changesStyles.sectionItems)}>
                      {section.items.map((item) => (
                        <SourceControlRow
                          key={`${item.displayCode}:${item.pathLabel}`}
                          item={item}
                          isScmBusy={props.isScmBusy}
                          onCopyPath={(path) =>
                            void props.onCopySourceControlPath(path)
                          }
                          onOpenDiff={(path, oldPath) => void props.onSelectDiff(path, oldPath)}
                          onStage={(sourceItem) =>
                            void props.onStageAction({
                              action: "stage",
                              item: sourceItem,
                            })
                          }
                          onUnstage={(sourceItem) =>
                            void props.onStageAction({
                              action: "unstage",
                              item: sourceItem,
                            })
                          }
                          onDiscard={(sourceItem) =>
                            void props.onDiscardChange(sourceItem)
                          }
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            </div>
          </TabsContent>

          <TabsContent
            value="history"
            xstyle={changesStyles.paneScroll}
          >
            <div className={sx(changesStyles.historyBody)}>
              <div className={sx(changesStyles.historyHead)}>
                <div className={sx(changesStyles.summaryLead)}>
                  <Badge
                    variant="outline"
                    className={sx(changesStyles.branchBadge)}
                  >
                    <GitBranch className={sx(changesStyles.branchIcon)} />
                    <span className={sx(changesStyles.truncate)}>
                      {props.sourceBranch}
                    </span>
                  </Badge>
                  <p className={sx(changesStyles.historyCount)}>
                    {formatRecentCommitCount(props.sourceHistory.length)}
                  </p>
                </div>
                {props.isScmBusy ? (
                  <Loader
                    aria-hidden
                    className={sx(changesStyles.busyLoader)}
                    size="xs"
                    variant="scan"
                  />
                ) : null}
              </div>

              {props.sourceHistory.length === 0 ? (
                <div className={sx(changesStyles.emptyNotice)}>
                  <p className={sx(changesStyles.emptyNoticeText)}>
                    {tI18n("workspace:workspaceChangesPanel.initialCommit")}</p>
                </div>
              ) : (
                <div className={sx(changesStyles.historyList)}>
                  {props.sourceHistory.slice(0, 10).map((item, index) => (
                    <SourceControlHistoryRow
                      key={`${item.hash}:${item.subject}`}
                      item={item}
                      isLast={
                        index === Math.min(props.sourceHistory.length, 10) - 1
                      }
                    />
                  ))}
                </div>
              )}
            </div>
          </TabsContent>

          {props.checks ? (
            <TabsContent
              value="checks"
              xstyle={changesStyles.paneScroll}
            >
              <ChecksTabContent
                checks={props.checks}
                verification={props.verification}
                intentCompliance={props.intentCompliance}
                sourceControlSummary={props.sourceControlSummary}
                sourceBranch={props.sourceBranch}
                changedCount={props.filteredScmItems.length}
                onSelectDiff={props.onSelectDiff}
                onFixVerificationWithAgent={props.onFixVerificationWithAgent}
              />
            </TabsContent>
          ) : null}
        </Tabs>
      </TabsContent>
    </Tabs>
  );
}
