import { afterEach, describe, expect, test } from "bun:test";
import { applyAppLocale } from "@/i18n";
import { BRIDGE_ATTENTION_PRIORITY } from "@/lib/bridge/attention-projection";
import { i18n } from "@/i18n";
import { BRIDGE_ATTENTION_SNOOZE_DURATIONS } from "@/lib/bridge/attention-snooze";
import {
  describeBridgeAttentionCounts,
  describeBridgeAttentionPrimaryAction,
  describeBridgeWaitingCount,
  BRIDGE_ATTENTION_KIND_LABEL,
  BRIDGE_LANE_LABEL,
  BRIDGE_SNOOZE_DURATION_LABEL_KEY,
  BRIDGE_TIER_LABEL,
} from "@/lib/bridge/bridge-vocabulary";
import { SIDEBAR_WORK_QUEUE_LANE_LABEL } from "@/lib/bridge/sidebar-work-queue";
import { BRIDGE_BOARD_FILTER_OPTIONS } from "@/lib/bridge/workspace-activity";

afterEach(() => {
  applyAppLocale("en");
});

describe("Bridge vocabulary", () => {
  test("a tier and the lane it fills share one word on every surface", () => {
    expect(BRIDGE_TIER_LABEL.blocking).toBe("Action required");
    expect(BRIDGE_TIER_LABEL.review).toBe("In review");
    expect(BRIDGE_LANE_LABEL["action-required"]).toBe(BRIDGE_TIER_LABEL.blocking);
    expect(BRIDGE_LANE_LABEL["in-review"]).toBe(BRIDGE_TIER_LABEL.review);
    expect(SIDEBAR_WORK_QUEUE_LANE_LABEL["action-required"]).toBe(BRIDGE_TIER_LABEL.blocking);
    expect(
      BRIDGE_BOARD_FILTER_OPTIONS.find((option) => option.value === "blocked")?.label,
    ).toBe(BRIDGE_TIER_LABEL.blocking);
  });

  test("the top bar counts what blocks and names review items separately", () => {
    expect(describeBridgeAttentionCounts({ blockingCount: 0, reviewCount: 0 })).toBe("Bridge");
    expect(describeBridgeAttentionCounts({ blockingCount: 1, reviewCount: 0 })).toBe(
      "Bridge · 1 action required",
    );
    expect(describeBridgeAttentionCounts({ blockingCount: 2, reviewCount: 3 })).toBe(
      "Bridge · 2 actions required · 3 in review",
    );
    expect(describeBridgeAttentionCounts({ blockingCount: 0, reviewCount: 1 })).toBe(
      "Bridge · 1 in review",
    );
    applyAppLocale("ko");
    expect(describeBridgeAttentionCounts({ blockingCount: 2, reviewCount: 3 })).toBe(
      "브리지 · 조치 필요 2개 · 리뷰 대기 3개",
    );
  });

  test("every kind has a label and an action in both languages", () => {
    const kinds = Object.keys(BRIDGE_ATTENTION_PRIORITY) as Array<keyof typeof BRIDGE_ATTENTION_PRIORITY>;
    for (const locale of ["en", "ko"] as const) {
      applyAppLocale(locale);
      for (const kind of kinds) {
        expect(BRIDGE_ATTENTION_KIND_LABEL[kind]).toBeTruthy();
        expect(BRIDGE_ATTENTION_KIND_LABEL[kind]).not.toContain("vocabulary.");
        expect(describeBridgeAttentionPrimaryAction(kind)).not.toContain("vocabulary.");
      }
    }
  });
});

describe("Bridge inbox words", () => {
  test("the waiting count is a sentence in either language", () => {
    expect(describeBridgeWaitingCount(1)).toBe("1 waiting on you");
    expect(describeBridgeWaitingCount(3)).toBe("3 waiting on you");
    expect(describeBridgeWaitingCount(0)).toBe("Nothing is waiting on you");
    applyAppLocale("ko");
    expect(describeBridgeWaitingCount(3)).toBe("3개가 기다리는 중");
    expect(describeBridgeWaitingCount(0)).toBe("기다리는 항목 없음");
  });

  test("every snooze length has words, and Korean has no English left", () => {
    const words = () => BRIDGE_ATTENTION_SNOOZE_DURATIONS.map((duration) => i18n.t(BRIDGE_SNOOZE_DURATION_LABEL_KEY[duration.id]));
    expect(words()).toEqual(["1 hour", "4 hours", "1 day", "1 week"]);
    applyAppLocale("ko");
    const korean = words();
    expect(korean).toEqual(["1시간", "4시간", "1일", "1주일"]);
    for (const word of korean) expect(word).not.toMatch(/[A-Za-z]/);
  });
});
