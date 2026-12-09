import { afterEach, describe, expect, test } from "bun:test";
import { applyAppLocale } from "@/i18n";
import { describeModelPinScope, resolveModelPinScope } from "@/lib/providers/model-pin-scope";

afterEach(() => applyAppLocale("en"));

const opus = { label: "Claude Opus 5.5" };
const auto = { isAuto: true, label: "Stave Auto" };

describe("the model pin scope line", () => {
  test("a picked model reads as pinned until Auto, for this task's turns only", () => {
    const scope = resolveModelPinScope({ selection: opus, autoAvailable: true });
    expect(scope).toEqual({ kind: "pinned", model: "Claude Opus 5.5" });
    expect(describeModelPinScope(scope!)).toBe(
      "Claude Opus 5.5 pinned from now · until you switch to Auto · helpers pick their model when they run",
    );
    applyAppLocale("ko");
    expect(describeModelPinScope(scope!)).toBe(
      "지금부터 Claude Opus 5.5 고정 · Auto로 바꿀 때까지 · 하위 작업은 실행 시 따로 결정",
    );
  });

  test("Auto is never resolved ahead of the turn, so it has no line", () => {
    expect(resolveModelPinScope({ selection: auto, autoAvailable: true })).toBeNull();
    // Switching back to Auto removes the line the pin showed.
    expect(resolveModelPinScope({ selection: auto, autoAvailable: true, agentRoute: "auto" })).toBeNull();
    expect(resolveModelPinScope({ selection: opus, autoAvailable: true, agentRoute: "auto" })).toBeNull();
  });

  test("with Stave Auto off there is no Auto to return to, so no pin is claimed", () => {
    expect(resolveModelPinScope({ selection: opus, autoAvailable: false })).toBeNull();
    expect(resolveModelPinScope({ selection: opus, autoAvailable: false, agentRoute: "pinned" })).toBeNull();
  });

  test("an Agent's pin reads like the composer's; its own Fixed model names the agent", () => {
    expect(resolveModelPinScope({ selection: opus, autoAvailable: true, agentRoute: "pinned" }))
      .toEqual({ kind: "pinned", model: "Claude Opus 5.5" });
    const fixed = resolveModelPinScope({ selection: opus, autoAvailable: false, agentRoute: "agent-fixed" });
    expect(fixed).toEqual({ kind: "agent-fixed", model: "Claude Opus 5.5" });
    expect(describeModelPinScope(fixed!)).toBe("Claude Opus 5.5 fixed by this agent · helpers pick their model when they run");
    applyAppLocale("ko");
    expect(describeModelPinScope(fixed!)).toBe("이 에이전트 설정으로 Claude Opus 5.5 고정 · 하위 작업은 실행 시 따로 결정");
  });

  test("no selection, or one without a name, has no line", () => {
    expect(resolveModelPinScope({ selection: null, autoAvailable: true })).toBeNull();
    expect(resolveModelPinScope({ selection: { label: " " }, autoAvailable: true })).toBeNull();
  });
});
