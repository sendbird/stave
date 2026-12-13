import { Database } from "bun:sqlite";
import { TarsConversationStore } from "../electron/persistence/tars-conversation-store";
import { TarsStore } from "../electron/persistence/tars-store";
import { RunLedgerStore } from "../electron/persistence/run-ledger-store";
import { createSecondaryRunCoordinator } from "../electron/main/runs/secondary-run-coordinator";
import { createTarsConversationService } from "../electron/main/tars-conversation-service";
import { applyTarsDecision, confirmTarsProposal } from "../electron/host-service/tars-decisions";
import { TarsProfileStore } from "../electron/persistence/tars-profile-store";
import type { PersistenceRepositoryRegistryEntry } from "../electron/persistence/types";
import { createTarsRuntime, type TarsExecutionObservation } from "../electron/host-service/tars-runtime";
import { actTars } from "../electron/host-service/tars-control";
import type { TarsInspectionReader } from "../electron/main/tars-inspections";
import type { SecondaryProviderExecutionRequest } from "../src/lib/runs/secondary-run";
import type { TarsDecision } from "../src/lib/tars/conversation";
import type { TarsResponsibility, TarsState } from "../src/lib/tars/types";
import { REGISTRY, SETTINGS, testContext } from "./tars-test-context";

export const START = "2026-11-05T00:00:00.000Z";
export const minutes = (count: number) => count * 60_000;

/**
 * The real stores, host runtime, decision admission and conversation service
 * on one database. Only the model (a fake planner that records every call),
 * the run port and the clock are simulated.
 */
export function followUpFixture(options: { filename?: string; maxTurns?: number; replies?: TarsDecision[];
  /** Runs while the model is "thinking", for changes that race the planner. */
  duringPlanner?: () => Promise<void> | void;
  /** The host's inspection reader; absent, every read is unavailable. */
  inspect?: TarsInspectionReader;
  /** Wires the delivery queue and a run port that starts a continuation of ended work as a new run (`continued`). */
  continueWork?: boolean;
  /** The work's task always has a turn running, so queued words wait until its Run ends. */
  taskBusy?: boolean;
  /** The registered repositories; absent, the one test project. */
  registry?: PersistenceRepositoryRegistryEntry[]; } = {}) {
  const database = new Database(options.filename ?? ":memory:");
  const conversations = new TarsConversationStore(database);
  if (!conversations.getSettings()) conversations.configure({ ...SETTINGS, maxTurns: options.maxTurns ?? SETTINGS.maxTurns });
  let clock = Date.parse(START);
  const now = () => new Date(clock).toISOString();
  const responsibilities = new TarsStore(database, { now });
  const profiles = new TarsProfileStore(database, { now });
  const registry = options.registry ?? REGISTRY;
  const ledger = new RunLedgerStore(database);
  const planner: SecondaryProviderExecutionRequest[] = [];
  const replies = [...(options.replies ?? [])];
  const observations = new Map<string, TarsExecutionObservation>();
  const runControls: string[] = [];
  const errors: unknown[] = [];
  const continued: string[] = [];
  const continuation = options.continueWork ? { messages: conversations, continuations: responsibilities.events,
    deliverMessage: async () => options.taskBusy ? "busy" as const : "sent" as const, hasUserTurn: () => false,
    // The new Run is observed running until a test says how it ends.
    continueWork: async (row: TarsResponsibility) => { continued.push(row.id); observations.set(row.id, { state: "running", detail: null });
      return `run-${row.id}-continued-${continued.length}`; } } : {};
  const runtime = createTarsRuntime({ ...continuation, store: responsibilities, now, validateScope: async () => {},
    profileLimit: (profileId) => profiles.get(profileId)?.maxConcurrentWork ?? 0,
    concurrencyLimit: () => conversations.getSettings()?.maxConcurrentResponsibilities ?? 0,
    prepareWorkspace: async () => "execution", prepareTask: async () => {}, findRun: async () => null,
    startRun: async (row) => `run-${row.id}`,
    // Unless a test says otherwise, the run is observed as it was last saved: an unchanged observation.
    observe: async (row) => observations.get(row.id) ?? { state: row.state === "preparing" ? "running" : row.state as TarsExecutionObservation["state"],
      detail: row.detail, detailCode: row.detailCode ?? null, detailParams: row.detailParams ?? null, stageAsksUser: row.stageAsksUser,
      ...(row.stageWait ? { stageWait: row.stageWait } : {}), runTurns: row.observedTurns },
    controlRun: async (_row, operation) => { runControls.push(operation); } });
  const coordinator = createSecondaryRunCoordinator({
    getLedger: () => ({ getRunAggregate: ledger.getAggregate.bind(ledger), claimRunStep: ledger.claimStep.bind(ledger),
      markRunStepWaiting: ledger.markStepWaiting.bind(ledger), completeRunStep: ledger.completeStep.bind(ledger),
      failRunStep: ledger.failStep.bind(ledger), cancelRunStep: ledger.cancelStep.bind(ledger), listRunReceipts: ledger.listReceipts.bind(ledger) }),
    executeHost: async (request) => {
      planner.push(request);
      await options.duringPlanner?.();
      const text = JSON.stringify(replies.shift() ?? { reply: "Noted.", actions: [] });
      return { executionId: request.executionId, providerId: request.input.providerId, model: request.input.model,
        status: "completed", text, truncated: false, eventCount: 2, collectedEventCount: 2,
        outputBytes: Buffer.byteLength(text), stopReason: null, error: null };
    },
    cancelHost: async () => ({ ok: true }), now,
  });
  const decisionPorts = { conversations, responsibilities, profiles, readRegistry: () => registry,
    requestTick: () => runtime.requestTick(), control: runtime.act, now };
  const service = createTarsConversationService({ conversations, responsibilities, profiles, coordinator, now,
    context: async (message) => testContext(responsibilities, registry, { profile: profiles.resolve(message.profileId), profiles: profiles.list() }),
    applyDecision: (input) => applyTarsDecision(input, decisionPorts),
    confirmProposal: (input) => confirmTarsProposal(input, decisionPorts),
    act: (input) => actTars(input, { conversations, runtime, now }),
    ...(options.inspect ? { inspect: options.inspect } : {}),
    retryDelaysMs: [60_000], onError: (error) => errors.push(error),
  });
  let made = 0;
  /** A responsibility Tars holds with a run, in the given state. */
  const responsibility = (state: TarsState, patch: Partial<TarsResponsibility> = {}, profileId?: string) => {
    const row = responsibilities.create({ ...(profileId ? { profileId } : {}), completionGoal: "implementation", requestId: `responsibility-${made++}`, title: `Release check ${made}`,
      instruction: "Original user mandate:\nVerify the release.\n\nProposed work unit within that mandate:\nRun the release checks.",
      acceptanceCriteria: ["Checks pass"], workspaceId: "source", repositoryPath: "/tmp/project", providerId: "codex" }, now());
    return responsibilities.patch(row.id, row.revision, { state, taskId: `tars-${row.id}`, executionWorkspaceId: "execution",
      agentRunId: `run-${row.id}`, ...patch }, now());
  };
  /** One host tick and the conversation queue it wakes, as the host's change event would. */
  const settle = async () => {
    runtime.requestTick(); await runtime.drain();
    service.wake(); await service.whenIdle(); await runtime.drain();
  };
  const automatic = () => conversations.list(1_000).filter((message) => message.origin?.kind === "followUp" || message.origin?.kind === "reask");
  const send = async (text: string, profileId?: string) => {
    const message = service.sendMessage({ requestId: `message-${made++}`, text }, profileId);
    await service.whenIdle(); await runtime.drain();
    return message;
  };
  return { database, conversations, responsibilities, profiles, runtime, service, planner, replies, observations, runControls, errors, continued,
    responsibility, settle, automatic, send, now, advance: (ms: number) => { clock += ms; },
    close: async () => { runtime.stop(); await service.stop(); if (!database.closed) database.close(); } };
}
