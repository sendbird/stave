import { savedHtmlReference } from "./artifacts";
import { i18n } from "@/i18n/runtime";
import { formatDuration } from "@/i18n/format";
import { formatRoutingDecision } from "../providers/routing-decision-label";
/**
 * An Agent run report as Markdown, for Copy Markdown and, later, for adding it
 * to a pull request description.
 *
 * Pure. Used by `src/components/agent-runs/AgentRunReportView.tsx`.
 */
import { describeAgentRunAccountSwitch } from "./account-pool";
import { EVIDENCE_SOURCE_LABELS, evidenceSourceLabel } from "./evidence";
import type { AgentRunMetrics, AgentRunReport } from "./report";

/** "2 replies from you · 1 reminder to report · sign-offs waited 12m on average (longest 20m)". */
export function describeAgentRunMetrics(metrics: AgentRunMetrics): string {
  const parts = [
    i18n.t("agentRuns:reportMarkdown.extraCopy312", { value1: metrics.userReplies, count: metrics.userReplies }),
    i18n.t("agentRuns:reportMarkdown.extraCopy313", { value1: metrics.nudges, count: metrics.nudges }),
    i18n.t("agentRuns:remaining.presentationCopy449", { v1: metrics.stuckStages }),
  ];
  if (metrics.signOffWaitAverageMs !== null && metrics.signOffWaitLongestMs !== null) {
    const average = formatDuration(metrics.signOffWaitAverageMs);
    const longest = formatDuration(metrics.signOffWaitLongestMs);
    parts.push(
      i18n.t("agentRuns:reportMarkdown.extraCopy314", { value1: metrics.signOffs, value3: average, value4: metrics.signOffs > 1 ? i18n.t("agentRuns:remaining.presentationCopy450", { v1: longest }) : "", count: metrics.signOffs }),
    );
  }
  return parts.join(" · ");
}

const OUTCOME_TITLES: Record<AgentRunReport["outcome"], string> = {
  get completed() { return i18n.t("agentRuns:reportMarkdown.completed"); },
  get cancelled() { return i18n.t("agentRuns:reportMarkdown.cancelled"); },
  get stopped() { return i18n.t("agentRuns:reportMarkdown.stopped"); },
};

const CRITERION_MARKS = { met: "[x]", unmet: "[ ]", unverified: "[?]" } as const;

/** How long the run worked: its active time from the host, else the span from its start to its end. */
export function reportDurationMs(report: Pick<AgentRunReport, "activeMs" | "startedAt" | "endedAt">): number {
  return report.activeMs ?? Math.max(0, Date.parse(report.endedAt) - Date.parse(report.startedAt));
}

export function describeReportTitle(report: AgentRunReport): string {
  const duration = formatDuration(reportDurationMs(report));
  return i18n.t(report.activeMs === undefined ? "agentRuns:reportMarkdown.summary" : "agentRuns:reportMarkdown.summaryActive", {
    outcome: OUTCOME_TITLES[report.outcome],
    duration,
    count: report.turnCount,
  });
}

export function formatAgentRunReportMarkdown(report: AgentRunReport): string {
  const lines: string[] = [
    `## ${describeReportTitle(report)}`,
    "",
    `**${report.workflowName}:** ${report.assignment.trim()}`,
  ];
  if (report.reason) lines.push("", i18n.t("agentRuns:reportMarkdown.extraCopy315", { value1: report.reason }));
  lines.push("", `### ${i18n.t("agentRuns:reportMarkdown.stagesHeading")}`);
  for (const stage of report.stages) {
    const summary = stage.summary ?? stage.detail;
    const statusKey = stage.status === "awaiting-sign-off"
      ? "agentRuns:reportMarkdown.stageStatus.awaitingSignOff"
      : `agentRuns:reportMarkdown.stageStatus.${stage.status}` as const;
    lines.push(`- **${stage.title}** — ${i18n.t(statusKey)}${summary ? `: ${summary}` : ""}`);
    for (const item of stage.plan ?? []) {
      lines.push(`  - [${item.status === "completed" ? "x" : " "}] ${item.content}`);
    }
    for (const decision of stage.decisions) {
      lines.push(i18n.t("agentRuns:reportMarkdown.extraCopy316", { value1: decision.decision, value2: decision.reason }));
    }
    for (const evidence of stage.evidence) {
      const ref = evidence.ref ? ` (${evidence.ref})` : evidence.command ? ` (\`${evidence.command}\`)` : "";
      const status = [
        evidence.outcome === "failed" ? i18n.t("agentRuns:reportMarkdown.extraCopy317") : null,
        evidence.exitCode !== undefined ? i18n.t("agentRuns:reportMarkdown.extraCopy318", { value1: evidence.exitCode ?? i18n.t("agentRuns:reportMarkdown.unknownExit") }) : null,
        evidence.freshness === "stale" ? i18n.t("agentRuns:reportMarkdown.extraCopy319") : evidence.freshness === "unknown" && evidence.kind === "check" ? i18n.t("agentRuns:reportMarkdown.extraCopy320") : null,
      ].filter(Boolean).join(" · ");
      lines.push(`  - ${evidenceSourceLabel(evidence)}: ${evidence.label}${ref}${status ? ` · ${status}` : ""}`);
    }
  }
  if (report.acceptanceCriteria.length > 0) {
    lines.push("", `### ${i18n.t("agentRuns:reportMarkdown.criteriaHeading")}`);
    for (const criterion of report.acceptanceCriteria) {
      lines.push(`- ${CRITERION_MARKS[criterion.status]} ${criterion.text}`);
    }
    // A criterion the agent could not check does not hold a run, so the summary says how many it left.
    const unverified = report.acceptanceCriteria.filter((criterion) => criterion.status === "unverified" && criterion.required !== false).length;
    if (unverified > 0) lines.push("", i18n.t("agentRuns:reportMarkdown.notVerifiedNote", { count: unverified }));
  }
  if (report.links.length > 0) {
    lines.push("", `### ${i18n.t("agentRuns:reportMarkdown.linksHeading")}`);
    for (const link of report.links) {
      lines.push(savedHtmlReference(link.url)
        ? `- ${link.label} — ${i18n.t("agentRuns:artifacts.localOnly")} — ${EVIDENCE_SOURCE_LABELS[link.source]}`
        : `- [${link.label}](${link.url}) — ${EVIDENCE_SOURCE_LABELS[link.source]}`);
    }
  }
  if (report.leftBehind.length > 0) {
    lines.push("", `### ${i18n.t("agentRuns:reportMarkdown.leftBehindHeading")}`);
    for (const item of report.leftBehind) lines.push(`- ${item}`);
  }
  if (report.accountSwitches?.length) {
    lines.push("", `### ${i18n.t("agentRuns:accountPool.reportHeading")}`);
    for (const change of report.accountSwitches) lines.push(`- ${describeAgentRunAccountSwitch(change)}`);
  }
  if (report.eventWaits?.length) {
    lines.push("", `### ${i18n.t("agentRuns:eventWait.reportHeading")}`);
    for (const line of report.eventWaits) lines.push(`- ${line.text}`);
  }
  if (report.metrics) {
    lines.push("", `_${describeAgentRunMetrics(report.metrics)}_`);
  }
  const decisions = report.routing?.flatMap((row) => row.decision ? [formatRoutingDecision(row.decision)] : []) ?? [];
  if (decisions.length) lines.push("", `### ${i18n.t("session:routingDecision.heading")}`, ...decisions.map((line) => `- ${line}`));
  return `${lines.join("\n")}\n`;
}

/** A Slack thread link: `https://<team>.slack.com/archives/<channel>/p<ts>`. */
export const SLACK_THREAD_URL = /^https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+/i;

/** The first Slack thread link in a text, such as the assignment it came from. */
export function findSlackThreadUrl(text: string): string | null {
  const match = text.match(/https:\/\/[a-z0-9-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d+[^\s)>\]]*/i);
  return match ? match[0] : null;
}

/** The turn that posts a report to a thread: one reply, with the user's Slack tools, no file changes. */
export function buildShareReportPrompt(threadUrl: string, markdown: string): string {
  return [
    `Post this run report as one reply in the Slack thread ${threadUrl}, using your Slack tools.`,
    "Keep it as it is apart from what Slack formatting needs, post it once, then say where you posted it.",
    "Do not change any files.",
    "",
    markdown,
  ].join("\n");
}

// The markers keep their pre-rename id: pull request bodies already carry it,
// and a changed marker would append a second report instead of replacing it.
const REPORT_START = "<!-- stave:mission-report -->";
const REPORT_END = "<!-- /stave:mission-report -->";

/**
 * The pull request body with the run report section added, or replaced
 * when an earlier report is already there, so adding it twice never repeats.
 */
export function mergeReportIntoPullRequestBody(body: string, reportMarkdown: string): string {
  const section = `${REPORT_START}\n${reportMarkdown.trim()}\n${REPORT_END}`;
  const start = body.indexOf(REPORT_START);
  const end = body.indexOf(REPORT_END);
  if (start !== -1 && end > start) {
    return `${body.slice(0, start)}${section}${body.slice(end + REPORT_END.length)}`;
  }
  const trimmed = body.trimEnd();
  return trimmed ? `${trimmed}\n\n${section}\n` : `${section}\n`;
}
