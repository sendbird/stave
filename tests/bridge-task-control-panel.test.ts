import { i18n } from "@/i18n/runtime";
import { describe, expect, test } from "bun:test";

const panelSource = await Bun.file(
  new URL(
    "../src/components/layout/BridgeTaskControlPanel.tsx",
    import.meta.url,
  ),
).text();
const inboxSource = await Bun.file(
  new URL("../src/components/layout/BridgeAttentionInbox.tsx", import.meta.url),
).text();
const workspaceCardSource = await Bun.file(
  new URL("../src/components/layout/BridgeWorkspaceCard.tsx", import.meta.url),
).text();

describe("Bridge inline control surface contract", () => {
  test("renders the complete interaction and running-turn controls", () => {
    expect(panelSource).toContain("<UserInputCard");
    expect(panelSource).toContain("<ToolApprovalCard");
    expect(panelSource).toContain("bridge:bridgeTaskControlPanel.steerNow");
    expect(i18n.getFixedT("en", "bridge")("bridgeTaskControlPanel.steerNow")).toBe("Steer now");
    expect(panelSource).toContain("bridge:bridgeTaskControlPanel.queueNext");
    expect(i18n.getFixedT("en", "bridge")("bridgeTaskControlPanel.queueNext")).toBe("Queue next");
    expect(panelSource).toContain("bridge:bridgeTaskControlPanel.stop");
    expect(i18n.getFixedT("en", "bridge")("bridgeTaskControlPanel.stop")).toBe("Stop");
    expect(panelSource).toContain("bridge:bridgeTaskControlPanel.openTask");
    expect(i18n.getFixedT("en", "bridge")("bridgeTaskControlPanel.openTask")).toBe("Open task");
    expect(panelSource).toContain("<TaskExecutionSummarySurface");
  });

  test("guards every mutating action with fresh identity validation", () => {
    expect(panelSource).toContain("getFreshCurrentState()");
    expect(panelSource).toContain("validateBridgeInteractionAction");
    expect(panelSource).toContain("validateBridgeTurnAction");
    expect(panelSource).toContain("validateBridgeQueueAction");
    expect(panelSource).toContain("requestId: expected.requestId");
  });

  test("keeps keyboard, announcement, and double-submit affordances wired", () => {
    expect(panelSource).toContain('event.key !== "Escape"');
    expect(panelSource).toContain('aria-live="polite"');
    expect(panelSource).toContain("busyAction != null");
    expect(panelSource).toContain("restoreTriggerFocus");
    expect(inboxSource).toContain("aria-expanded");
    expect(workspaceCardSource).toContain('data-bridge-task-row="true"');
  });

  test("matches a question that outlived its turn the way its row does", () => {
    // Shown and sent without the turn, through the helper the row uses.
    expect(panelSource).toContain("bridgeInteractionOutlivesTurn(pendingInteraction?.part)");
    expect(panelSource).toContain("bridgeInteractionOutlivesTurn(pendingInteraction.part)");
  });

  test("a late answer outcome only settles the request the panel still shows", () => {
    // A card reuses one panel for its tasks: every send, approval or answer,
    // records itself before it goes out, and an outcome for an earlier one
    // leaves the current controls alone (bridgeAnswerNotice gets false).
    const recorded = panelSource.indexOf("lastSentRequest.current = sentKey;");
    expect(recorded).toBeGreaterThan(-1);
    expect(recorded).toBeLessThan(panelSource.indexOf("resolveApproval({", recorded));
    expect(recorded).toBeLessThan(panelSource.indexOf("void resolveUserInput({", recorded));
    expect(panelSource).toContain("bridgeAnswerNotice(outcome, panelOpen.current && lastSentRequest.current === sentKey)");
  });

  test("mounts the control panel from both the needs rail and the board card", () => {
    expect(inboxSource).toContain("<BridgeTaskControlPanel");
    expect(workspaceCardSource).toContain("<BridgeTaskControlPanel");
    expect(inboxSource).toContain("returnFocusElementId");
    expect(workspaceCardSource).toContain("returnFocusElementId");
  });
});
