import type { StageFacts, StageReport } from "./domain";

const BUDGET = 3_000;

// Budget the escaped value, including both halves of a supplementary character.
function excerpt(value: string, budget: number): string {
  if (JSON.stringify(value).length <= budget) return value;
  let prefix = "";
  let remaining = budget - 3;
  for (const char of value) {
    remaining -= JSON.stringify(char).length - 2;
    if (remaining < 0) break;
    prefix += char;
  }
  return prefix + "…";
}

export function describeChecks(commands: StageFacts["commands"]): string {
  const full = JSON.stringify(commands);
  // i18n-ignore: model-facing execution context
  if (full.length <= BUDGET) return `Observed checks: ${full}`;

  // Reserve space for both the newest observation and a previous failure.
  // Pick whole rows by priority, then restore the order they actually ran in.
  const latest = new Map<string, number>();
  const failures = new Set<string>();
  const rows = commands.map((check, index) => {
    const key = JSON.stringify([check.command, check.sourceRevision]);
    latest.set(key, index);
    if (check.outcome === "failed" || (check.exitCode !== null && check.exitCode !== 0)) failures.add(key);
    const serialized = JSON.stringify(check);
    const text = serialized.length <= 1_450 ? serialized : JSON.stringify({
      excerpt: true,
      command: excerpt(check.command, 900),
      exitCode: check.exitCode,
      outcome: check.outcome,
      provenance: check.provenance,
      toolCallId: check.toolCallId && JSON.stringify(check.toolCallId).length <= 160 ? check.toolCallId : null,
      turnId: check.turnId && JSON.stringify(check.turnId).length <= 160 ? check.turnId : undefined,
    });
    return { index, key, text };
  });
  const ranked = rows.map(row => {
    // Never retain an old failure on its own if the same check ran again.
    const recent = latest.get(row.key) === row.index;
    const priority = row.index === commands.length - 1 ? 3 : recent && failures.has(row.key) ? 2 : Number(recent);
    return { ...row, priority };
  });
  const selected = new Set<number>();
  let remaining = BUDGET - 2;
  for (const row of ranked.sort((a, b) => b.priority - a.priority || b.index - a.index)) {
    if (row.priority === 0 && !selected.has(latest.get(row.key)!)) continue;
    const size = row.text.length + Number(selected.size > 0);
    if (size > remaining) continue;
    selected.add(row.index);
    remaining -= size;
  }
  const kept = rows.filter(row => selected.has(row.index)).map(row => row.text);
  // i18n-ignore: model-facing execution context
  return `Checks omitted: ${rows.length - kept.length}\nObserved checks: [${kept.join(",")}]`;
}

export function describeReport(report: StageReport): string {
  const full = JSON.stringify(report);
  if (full.length <= BUDGET) return full;
  if (report.outcome === "blocked") {
    return JSON.stringify({
      excerpt: true, outcome: report.outcome, kind: report.kind,
      missing: excerpt(report.missing, 1_200),
      suggestedAction: report.suggestedAction && excerpt(report.suggestedAction, 800),
      evidence: report.evidence && excerpt(report.evidence, 800),
    });
  }
  return JSON.stringify({
    excerpt: true, outcome: report.outcome, summary: excerpt(report.summary, 2_000),
    reviewVerdict: report.reviewVerdict, reviewRecommendation: report.reviewAssessment?.recommendation,
    criterionCounts: report.acceptanceCriteria?.reduce<Record<string, number>>((counts, { status }) => {
      counts[status] = (counts[status] ?? 0) + 1;
      return counts;
    }, {}),
    evidenceCount: report.evidence.length, artifactCount: report.artifacts.length,
  });
}
