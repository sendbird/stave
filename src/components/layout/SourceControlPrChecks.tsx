import { ChevronRight, RefreshCw } from "lucide-react";
import { PullRequestFixMenuItem } from "./pull-request/PullRequestFixMenuItem";
import { useAppStore } from "@/store/app.store";
import { openTarsPrCiFixDraft } from "@/components/tars/ask-tars";
import { Button, Loader } from "@/components/ui";
import { Button as AuiButton } from "@/components/aui/components/Button";
import { StateMark } from "@/components/aui/components/StateMark";
import type { WorkState } from "@/components/aui/components/state-vocabulary";
import { Tooltip } from "@/components/aui/components/Tooltip";
import { disclosureChevron } from "@/components/aui/recipes/disclosure-chevron";
import { typeRoles } from "@/components/aui/recipes/type-roles";
import { sx } from "@/components/aui/utils/stylex";
import { AsyncBoundary, panelLoadState } from "@/components/system/AsyncBoundary";
import { useTranslation } from "@/i18n";
import { formatNumber } from "@/i18n/format";
import type { GitHubPrActivityResult, GitHubPrWorkflowJob, GitHubPrWorkflowRun } from "@/lib/github-pr-activity";
import { useCallback, useRef, useState } from "react";
import { reviewsStyles as styles } from "./source-control-reviews-panel.styles";
import { prActivityError, requestPrActivity, usePrActivityRead, type PrActivityTarget } from "./use-github-pr-activity";

const states = {
  queued: "prActivity.queued",
  in_progress: "prActivity.inProgress",
  completed: "prActivity.completed",
  failure: "prActivity.failure",
  success: "prActivity.success",
  cancelled: "prActivity.cancelled",
  skipped: "prActivity.skipped",
  timed_out: "prActivity.timedOut",
} as const;

/** GitHub's run and job states drawn in the shared work-state vocabulary. */
const STATE_WORK: Record<keyof typeof states, WorkState> = {
  queued: "queued",
  in_progress: "working",
  completed: "ready",
  failure: "failed",
  success: "ready",
  cancelled: "stopped",
  skipped: "skipped",
  timed_out: "failed",
};

function knownState(state: string) {
  return Object.hasOwn(states, state) ? state as keyof typeof states : undefined;
}

function failed(conclusion: string) {
  return conclusion === "failure" || conclusion === "timed_out";
}

/** A run's or job's state; a value Stave does not know keeps GitHub's word. */
function ActivityState({ state }: { state: string }) {
  const { t } = useTranslation("sourceControl");
  const known = knownState(state);
  // The word takes the caption size of the row it ends.
  return (
    <span className={sx(typeRoles.caption, styles.activityState)}>
      <StateMark state={known ? STATE_WORK[known] : "unknown"} showLabel label={known ? t(states[known]) : state} />
    </span>
  );
}

/** The PR activity sections' refresh: an icon at the section header's end, as on the inbox strip. */
export function PrActivityRefreshButton({ busy, onRefresh }: { busy: boolean; onRefresh: () => void }) {
  const { t } = useTranslation("sourceControl");
  return (
    <Tooltip content={t("sourceControlReviewsPanel.refresh")}>
      <Button type="button" size="sm" iconOnly variant="ghost" disabled={busy}
        aria-label={t("sourceControlReviewsPanel.refresh")} onClick={onRefresh}>
        <RefreshCw aria-hidden className={sx(busy && styles.spinning)} />
      </Button>
    </Tooltip>
  );
}

function JobRow({ job, runId, prUrl, cwd }: PrActivityTarget & { job: GitHubPrWorkflowJob; runId: number }) {
  const { t } = useTranslation("sourceControl");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [log, setLog] = useState<Extract<GitHubPrActivityResult, { kind: "log" }> | null>(null);

  async function toggleLog() {
    if (log) {
      setLog(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      setLog(await requestPrActivity({ action: "log", prUrl, cwd, runId, jobId: job.id }, "log"));
    } catch (cause) {
      setError(prActivityError(cause));
    } finally {
      setLoading(false);
    }
  }

  return (
    <li className={sx(styles.conversationSection)}>
      <div className={sx(styles.activityHeader)}>
        <span className={sx(styles.threadPath)}>{job.name}</span>
        <ActivityState state={job.conclusion || job.status} />
      </div>
      {job.failedSteps.length ? (
        <ul className={sx(styles.activityList)}>
          {job.failedSteps.map((step) => (
            <li key={step.number} className={sx(styles.bodyText)}>
              {t("prActivity.failedStep", { number: formatNumber(step.number), name: step.name })}
            </li>
          ))}
        </ul>
      ) : null}
      {job.status === "completed" && failed(job.conclusion) ? (
        <div className={sx(styles.activityActions)}>
          <Button type="button" size="sm" variant="ghost" disabled={loading}
            aria-expanded={!!log} onClick={() => void toggleLog()}>
            {loading ? t("prActivity.loadingLog") : log ? t("prActivity.hideLog") : t("prActivity.showLog")}
          </Button>
        </div>
      ) : null}
      {error ? <p role="alert" className={sx(styles.activityError)}>{error}</p> : null}
      {log ? (
        log.text ? (
          <>
            {log.truncated ? <p className={sx(styles.mutedText)}>{t("prActivity.truncatedLog")}</p> : null}
            <pre className={sx(styles.logTail)} tabIndex={0} aria-label={t("prActivity.logTail")}>{log.text}</pre>
          </>
        ) : <p className={sx(styles.mutedText)}>{t("prActivity.emptyLog")}</p>
      ) : null}
    </li>
  );
}

function WorkflowJobs({ runId, prUrl, cwd }: PrActivityTarget & { runId: number }) {
  const { t } = useTranslation("sourceControl");
  const request = useCallback(() => requestPrActivity({ action: "jobs", prUrl, cwd, runId }, "jobs"), [prUrl, cwd, runId]);
  const { value, loading, error, refresh } = usePrActivityRead<"jobs">(request);
  const ownPr = useAppStore(state => state.workspacePrInfoById[state.activeWorkspaceId]?.pr);
  const [rerun, setRerun] = useState<"idle" | "busy" | "sent">("idle");
  const [rerunError, setRerunError] = useState("");
  const writing = useRef(false);

  async function rerunFailed() {
    if (!value || writing.current) return;
    writing.current = true;
    setRerun("busy");
    setRerunError("");
    try {
      await requestPrActivity({ action: "rerun", prUrl, cwd, runId, attempt: value.attempt }, "written");
      setRerun("sent");
    } catch (cause) {
      setRerunError(prActivityError(cause));
      setRerun("idle");
    } finally {
      writing.current = false;
    }
  }

  return (
    <AsyncBoundary
      state={panelLoadState({ data: value, loaded: value !== null, loading, error })}
      onRetry={() => void refresh()}
      pending={<Loader role="status" aria-label={t("prActivity.loadingCi")} size="xs" />}
    >
      {(jobs) => jobs ? (
        <>
          <div className={sx(styles.activityHeader)}>
            <p className={sx(styles.mutedText)}>
              {t("prActivity.attempt", { number: formatNumber(jobs.attempt) })}
            </p>
            <ActivityState state={jobs.conclusion || jobs.status} />
          </div>
          {jobs.jobs.length ? (
            <ul className={sx(styles.activityList)}>
              {jobs.jobs.map((job) => <JobRow key={job.id} job={job} runId={runId} prUrl={prUrl} cwd={cwd} />)}
            </ul>
          ) : <p className={sx(styles.mutedText)}>{t("prActivity.noJobs")}</p>}
          {jobs.omitted > 0 ? <p className={sx(styles.mutedText)}>{t("prActivity.omittedJobs", { count: jobs.omitted })}</p> : null}
          {jobs.status === "completed" && failed(jobs.conclusion) ? (
            <div className={sx(styles.activityActions)}>
              <Button type="button" size="sm" variant="outline" disabled={rerun !== "idle"} onClick={() => void rerunFailed()}>
                {rerun === "busy" ? t("prActivity.requestingRerun") : t("prActivity.rerunFailed")}
              </Button>
              {ownPr?.url === prUrl ? <PullRequestFixMenuItem button pr={ownPr} cwd={cwd} /> : <Button type="button" size="sm" variant="ghost" onClick={() => void openTarsPrCiFixDraft(prUrl)}>
                {t("tarsCI.fixAction")}
              </Button>}
            </div>
          ) : null}
          {rerunError ? <p role="alert" className={sx(styles.activityError)}>{rerunError}</p> : null}
          {rerun === "sent" ? <p role="status" className={sx(styles.mutedText)}>{t("prActivity.rerunRequested")}</p> : null}
        </>
      ) : null}
    </AsyncBoundary>
  );
}

export function SourceControlPrChecks({ prUrl, cwd }: PrActivityTarget) {
  const { t } = useTranslation("sourceControl");
  const request = useCallback(() => requestPrActivity({ action: "runs", prUrl, cwd }, "runs"), [prUrl, cwd]);
  const { value, loading, error, refresh } = usePrActivityRead<"runs">(request);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  // A refresh keeps the run list on screen, so the open run's jobs are read again by remounting them.
  const [generation, setGeneration] = useState(0);

  function runName(run: GitHubPrWorkflowRun) {
    return t("prActivity.runName", { name: run.name || t("prActivity.workflowRun"), id: String(run.id) });
  }

  return (
    <section className={sx(styles.activityPane)}>
      <div className={sx(styles.activityHeader)}>
        <h3 className={sx(styles.sectionLabel)}>{t("prActivity.workflowRuns")}</h3>
        <PrActivityRefreshButton busy={loading} onRefresh={() => {
          setGeneration((current) => current + 1);
          void refresh();
        }} />
      </div>
      <AsyncBoundary
        state={panelLoadState({ data: value, loaded: value !== null, loading, error })}
        onRetry={() => void refresh()}
        pending={<Loader role="status" aria-label={t("prActivity.loadingCi")} size="xs" />}
      >
        {(runs) => runs ? (
          <>
            {runs.runs.length ? (
              <ul className={sx(styles.activityList)}>
                {runs.runs.map((run) => {
                  const open = selectedId === run.id;
                  return (
                    <li key={run.id} className={sx(styles.timelineItem, styles.conversationSection)}>
                      <AuiButton type="button" variant="quiet" size="sm" flushInline xstyle={styles.runButton} aria-expanded={open}
                        onClick={() => setSelectedId(open ? null : run.id)}>
                        <ChevronRight aria-hidden className={sx(disclosureChevron.base, open && disclosureChevron.openQuarter)} />
                        {runName(run)}
                      </AuiButton>
                      {open ? <WorkflowJobs key={generation} runId={run.id} prUrl={prUrl} cwd={cwd} /> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p className={sx(styles.mutedText)}>{t("prActivity.noRuns")}</p>}
            {runs.partial ? <p className={sx(styles.mutedText)}>{t("prActivity.partialRuns")}</p> : null}
            {!runs.partial && runs.omitted > 0 ? <p className={sx(styles.mutedText)}>{t("prActivity.omittedRuns", { count: runs.omitted })}</p> : null}
          </>
        ) : null}
      </AsyncBoundary>
    </section>
  );
}
