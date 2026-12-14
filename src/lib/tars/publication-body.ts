import type { TarsCriterionSource, TarsReportModel } from "./report-model";
import { TARS_PUBLISH_BODY_MAX_CHARS, type TarsPublishSource } from "./publication";

/**
 * The draft pull request's body, built by the host from the responsibility's
 * frozen report so the renderer and the model never supply it: what was
 * asked, each acceptance criterion with its met or unmet status and what
 * decided it, and the verification evidence the report recorded.
 *
 * The body is repository content sent to GitHub, not Stave interface copy, so
 * it is written in English and never translated.
 */

type ReportPart = Pick<TarsReportModel, "state" | "criteria" | "evidenceGroups" | "frozenAt" | "finalRevision" | "outcome">;

const STATUS_WORD = { met: "met", unmet: "unmet", unverified: "unverified", notReported: "not reported" } as const;
const SOURCE_WORD = { stave: "Verified by Stave", provider: "Provider result", agent: "Agent reported" } as const;

/** Keeps run and model text on one line and escapes the characters GitHub would read as markup. */
function inline(text: string) {
  return text.replace(/\s+/g, " ").trim().replace(/([\\`*_[\]<>|])/g, "\\$1");
}

function describeSource(source: TarsCriterionSource) {
  // i18n-ignore: pull request body sent to GitHub
  if (source.kind === "agent") return `agent report in ${inline(source.stageTitle)}${source.revision ? ` on ${source.revision}` : ""}`;
  // i18n-ignore: pull request body sent to GitHub
  if (source.kind === "check") return `${source.exitCode === null ? "check not run" : source.exitCode === 0 ? "check passed" : `check failed (exit ${source.exitCode})`}: ${inline(source.name)}${source.revision ? ` on ${source.revision}` : ""}`;
  return null;
}

/** What a draft pull request says about a result the run reported complete and Stave could not verify. */
// i18n-ignore: pull request text sent to GitHub
export const TARS_UNVERIFIED_NOTE = "**Not verified by Stave.** The agent reported this work complete, but no check Stave ran and no independent review passed on the final revision. Review the change and its CI before relying on it.";

/** The one sentence a pull request says when it targets the remote default because its intended base is not on the remote. */
export function tarsBaseChangeNote(change: { base: string; sourceBase: string }) {
  // i18n-ignore: pull request text sent to GitHub
  return `Opened against ${inline(change.base)}, the remote default branch, because the intended base ${inline(change.sourceBase)} was not found on the remote.`;
}

export function buildTarsPublicationBody(args: { title: string; report: ReportPart | null; source?: TarsPublishSource;
  /** Set when the pull request targets the remote default instead of the intended base, which is missing on the remote. */
  baseChange?: { base: string; sourceBase: string } | null;
  /** The run reported the work complete, but no check Stave ran and no independent review passed on its final revision. */
  unverified?: boolean }): string {
  const { report } = args;
  // i18n-ignore: pull request body sent to GitHub
  const lines = ["## Summary", "", inline(args.title), ""];
  if (args.baseChange) lines.push(tarsBaseChangeNote(args.baseChange), "");
  if (report && report.criteria.length) {
    // i18n-ignore: pull request body sent to GitHub
    lines.push("## Acceptance criteria", "");
    for (const criterion of report.criteria) {
      const source = describeSource(criterion.source);
      lines.push(`- [${criterion.status === "met" ? "x" : " "}] ${inline(criterion.text)} (${STATUS_WORD[criterion.status]}${source ? `; ${source}` : ""})`);
    }
    lines.push("");
  }
  const evidence = report?.evidenceGroups.flatMap((group) => group.evidence.map((item) => ({ group, item }))) ?? [];
  // i18n-ignore: pull request body sent to GitHub
  lines.push("## Verification", "");
  if (args.unverified) lines.push(TARS_UNVERIFIED_NOTE, "");
  if (evidence.length) {
    for (const { group, item } of evidence.slice(0, 40)) {
      const detail = item.evidence.command ? ` \`${item.evidence.command.replace(/`/g, "'").slice(0, 200)}\`` : "";
      const source = item.verified ? SOURCE_WORD.stave : item.source === "stave" ? "Stave result" : SOURCE_WORD[item.source];
      lines.push(`- ${inline(group.stageTitle)}: ${inline(item.evidence.label)}${detail} (${source}${item.revision ? ` on ${item.revision}` : ""})`);
    }
    // i18n-ignore: pull request body sent to GitHub
    if (evidence.length > 40) lines.push(`- ${evidence.length - 40} more in the Stave report`);
  } else {
    // i18n-ignore: pull request body sent to GitHub
    lines.push("- No verification evidence was recorded in the report.");
  }
  lines.push("");
  if (report?.state === "frozen") {
    // i18n-ignore: pull request body sent to GitHub
    lines.push(`Report frozen at ${report.frozenAt ?? "an unknown time"}${report.finalRevision ? ` on revision ${report.finalRevision}` : ""}.`, "");
  }
  // i18n-ignore: pull request body sent to GitHub
  lines.push("---", "", args.source === "automatic" ? "Opened as a draft automatically by Tars in Stave for the requested publication goal. It was not merged or deployed." : "Opened as a draft by Tars in Stave after the user confirmed it. It was not merged or deployed.");
  const body = lines.join("\n");
  return body.length <= TARS_PUBLISH_BODY_MAX_CHARS ? body : `${body.slice(0, TARS_PUBLISH_BODY_MAX_CHARS - 2)}\n…`;
}
