import { afterEach, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { randomUUID } from "node:crypto";
import { buildInlineRenderUrl } from "../src/lib/inline-render/inline-render";
import { archiveReportArtifacts } from "../electron/host-service/supervision/report-artifacts";
import { createInlineRenderStore } from "../electron/main/inline-render/inline-render-store";
import { AgentRunStore } from "../electron/persistence/agent-run-store";
import { submittedArtifactsForTurn } from "../src/lib/agent-runs/answer-submissions";
import { MAX_REPORT_SUBMISSIONS, recordReportSubmission, savedHtmlReference, type ReportArtifact } from "../src/lib/agent-runs/artifacts";
import { recordStageReport } from "../src/lib/agent-runs/commands";
import { currentStageRecord, type AgentRunAggregate } from "../src/lib/agent-runs/domain";
import { AGENT_RUN_NOW, COMPLETE_REPORT, agentRunFixture, patchCurrent } from "./fixtures/agent-run-fixtures";

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function harness() {
  const root = await mkdtemp(path.join(tmpdir(), "stave-report-submissions-")); roots.push(root);
  const workspacePath = path.join(root, "workspace"); await mkdir(workspacePath);
  const pages = createInlineRenderStore({ rootDir: () => path.join(root, "app-data") });
  const dbPath = path.join(root, "agent-runs.sqlite");
  let db = new Database(dbPath);
  let store = new AgentRunStore(db);
  const created = patchCurrent(agentRunFixture(), { status: "running", startedAt: AGENT_RUN_NOW.toISOString() });
  store.create({ agentRun: created.agentRun, upserts: created.stages, events: [] }, AGENT_RUN_NOW);
  const id = created.agentRun.id;
  const aggregate = () => store.getAggregate(id)!;
  /** One accepted report, as the host records it: archive, then record before merging. */
  const report = async (turnId: string, files: Record<string, string>) => {
    const artifacts: ReportArtifact[] = [];
    for (const [label, html] of Object.entries(files)) {
      const file = path.join(workspacePath, `${label}.html`);
      await writeFile(file, html);
      artifacts.push({ label, url: pathToFileURL(file).href });
    }
    const current = aggregate();
    const archived = await archiveReportArtifacts({
      artifacts, previousArtifacts: current.stages.flatMap((stage) => stage.report?.outcome === "complete" ? stage.report.artifacts : []),
      workspacePath, agentRunId: id, taskId: current.agentRun.leadTaskId, turnId, store: pages,
    });
    const record = currentStageRecord(current);
    store.apply(recordStageReport({
      aggregate: current, expected: { stageId: record.stageId, attempt: record.attempt },
      report: { ...COMPLETE_REPORT, artifacts: archived.artifacts }, turnId, now: AGENT_RUN_NOW,
    }), AGENT_RUN_NOW);
    return archived.artifacts;
  };
  /** A blocked report in the same stage, as the host records it. */
  const block = (turnId: string) => {
    const current = aggregate();
    const record = currentStageRecord(current);
    store.apply(recordStageReport({
      aggregate: current, expected: { stageId: record.stageId, attempt: record.attempt },
      report: { outcome: "blocked", missing: "Need access.", kind: "permission" }, turnId, now: AGENT_RUN_NOW,
    }), AGENT_RUN_NOW);
  };
  const restart = () => { db.close(); db = new Database(dbPath); store = new AgentRunStore(db); };
  const submitted = (turnId: string, inline?: Set<string>) => submittedArtifactsForTurn({ detail: aggregate(), turnId, inlineRenderIds: inline });
  const opens = (turnId: string, inline?: Set<string>) => submitted(turnId, inline).links.map((link) => link.label);
  return { report, block, restart, aggregate, submitted, opens, close: () => db.close() };
}

test("with comparison A and B both retained, each answer opens only the page it submitted, also after a restart", async () => {
  const h = await harness();
  const [a] = await h.report("turn-1", { "Comparison A": "<h1>A</h1>" });
  const [b] = await h.report("turn-2", { "Comparison B": "<h1>B</h1>" });
  const stage = currentStageRecord(h.aggregate());
  expect(stage.report?.outcome === "complete" && stage.report.artifacts.map((artifact) => artifact.label)).toEqual(["Comparison A", "Comparison B"]);
  expect(h.opens("turn-1")).toEqual(["Comparison A"]);
  expect(h.opens("turn-2")).toEqual(["Comparison B"]);
  expect(stage.report?.submissions).toEqual([
    { turnId: "turn-1", turnRevision: 1, reportRevision: 1, htmlIds: [savedHtmlReference(a!.url)!] },
    { turnId: "turn-2", turnRevision: 1, reportRevision: 2, htmlIds: [savedHtmlReference(b!.url)!] },
  ]);
  h.restart();
  expect(h.opens("turn-1")).toEqual(["Comparison A"]);
  expect(h.opens("turn-2")).toEqual(["Comparison B"]);
  expect(h.opens("turn-never-reported")).toEqual([]);
  h.close();
});

test("a corrected report in the same turn replaces that answer's pages; the earlier answer keeps its own", async () => {
  const h = await harness();
  await h.report("turn-1", { "Comparison A": "<h1>A</h1>" });
  await h.report("turn-2", { "Comparison B": "<h1>B</h1>" });
  await h.report("turn-2", { "Comparison B fixed": "<h1>B, fixed</h1>" });
  expect(h.opens("turn-2")).toEqual(["Comparison B fixed"]);
  expect(h.opens("turn-1")).toEqual(["Comparison A"]);
  // The corrected report has no page: the answer no longer offers one.
  await h.report("turn-2", {});
  expect(h.opens("turn-2")).toEqual([]);
  expect(h.opens("turn-1")).toEqual(["Comparison A"]);
  h.close();
});

test("a page reused by identical content opens from both answers that submitted it", async () => {
  const h = await harness();
  const [first] = await h.report("turn-1", { "Comparison A": "<h1>A</h1>" });
  const [again] = await h.report("turn-2", { "Comparison A": "<h1>A</h1>" });
  expect(again!.url).toBe(first!.url);
  expect(h.opens("turn-1")).toEqual(["Comparison A"]);
  expect(h.opens("turn-2")).toEqual(["Comparison A"]);
  h.close();
});

test("a page shown inline in the answer is offered once, and a page the run no longer keeps is counted, not linked", async () => {
  const h = await harness();
  const [a, b] = await h.report("turn-1", { "Comparison A": "<h1>A</h1>", "Comparison B": "<h1>B</h1>" });
  expect(h.opens("turn-1", new Set([savedHtmlReference(a!.url)!]))).toEqual(["Comparison B"]);
  const detail = h.aggregate();
  const withoutB: AgentRunAggregate = { ...detail, stages: detail.stages.map((stage) => stage.report?.outcome === "complete"
    ? { ...stage, report: { ...stage.report, artifacts: stage.report.artifacts.filter((artifact) => artifact.url !== b!.url) } }
    : stage) };
  expect(submittedArtifactsForTurn({ detail: withoutB, turnId: "turn-1" })).toMatchObject({ links: [{ label: "Comparison A" }], missing: 1 });
  h.close();
});

test("a blocked report keeps earlier answers' pages; the list stays bounded", async () => {
  // A later blocked report in the same stage: the earlier answer still opens the page it submitted, also after a restart and a later report.
  const h = await harness();
  await h.report("turn-1", { "Comparison A": "<h1>A</h1>" });
  h.block("turn-2");
  expect(h.submitted("turn-1")).toMatchObject({ links: [{ label: "Comparison A" }], missing: 0 });
  h.restart();
  expect(h.submitted("turn-1")).toMatchObject({ links: [{ label: "Comparison A" }], missing: 0 });
  await h.report("turn-3", { "Comparison C": "<h1>C</h1>" });
  expect(h.submitted("turn-1")).toMatchObject({ links: [{ label: "Comparison A" }], missing: 0 });
  expect(h.opens("turn-3")).toEqual(["Comparison C"]);
  h.close();

  const running = patchCurrent(agentRunFixture(), { status: "running", startedAt: AGENT_RUN_NOW.toISOString() });
  const submissions = [{ turnId: "turn-1", turnRevision: 1, reportRevision: 1, htmlIds: ["page"] }];
  const reported = patchCurrent(running, { reportRevision: 1, report: { ...COMPLETE_REPORT, reportedAt: AGENT_RUN_NOW.toISOString(), turnId: "turn-1", turnRevision: 1, submissions } });
  const record = currentStageRecord(reported);
  const change = recordStageReport({ aggregate: reported, expected: { stageId: record.stageId, attempt: record.attempt },
    report: { outcome: "blocked", missing: "Need access.", kind: "permission" }, turnId: "turn-2", now: AGENT_RUN_NOW });
  expect(change.upserts[0]!.report?.submissions).toEqual(submissions);
  let list = recordReportSubmission({ previous: [], submitted: [{ label: "x", url: "https://example.com/x" }], turnId: "t", turnRevision: 1, reportRevision: 1 });
  expect(list).toEqual([]);
  for (let index = 0; index < MAX_REPORT_SUBMISSIONS + 5; index += 1) {
    const url = buildInlineRenderUrl({ renderId: `${"0".repeat(16)}-${randomUUID()}`, networkPolicy: "blocked" });
    list = recordReportSubmission({ previous: list, submitted: [{ label: "x", url }], turnId: `turn-${index}`, turnRevision: 1, reportRevision: index + 1 });
  }
  expect(list).toHaveLength(MAX_REPORT_SUBMISSIONS);
  expect(list[0]!.turnId).toBe("turn-5");
});
