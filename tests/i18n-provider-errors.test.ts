import { afterEach, expect, test } from "bun:test";
import { applyRuntimeLocale } from "@/i18n/runtime";
import { formatProviderErrorDisplay } from "@/lib/providers/error-display";
import { isUsageLimitErrorText } from "@/lib/providers/usage-limit-stop";
import { parseProviderErrorNotice } from "@/lib/providers/provider-error-recovery";
import { stepsFromMessages } from "@/lib/agent-progress/from-messages";
import { buildTaskExecutionSummary } from "@/lib/bridge/task-execution-summary";
import type { ChatMessage } from "@/types/chat";
import { formatSystemEventDisplay } from "@/lib/session/system-event-display";
import { toCodexUserFacingErrorMessage } from "../electron/providers/codex-app-server-errors";

afterEach(() => applyRuntimeLocale("en"));

test("Claude write loss distinguishes messages and settings in both languages", () => {
  for (const [locale, disk, resume, settings] of [
    ["en", "disk space", "Resuming", "settings"],
    ["ko", "디스크 공간", "재개", "설정"],
  ] as const) {
    applyRuntimeLocale(locale);
    const transcript = formatSystemEventDisplay("Claude transcript writes lost.");
    const config = formatSystemEventDisplay("Claude settings writes lost.");
    const both = formatSystemEventDisplay("Claude transcript and settings writes lost.");
    for (const text of [transcript, config, both]) expect(text).toContain(disk);
    expect(transcript).toContain(resume);
    expect(config).not.toContain(resume);
    expect(config).toContain(settings);
    expect(both).toContain(resume);
    expect(both).toContain(settings);
  }
});

test("Korean error presentation preserves canonical usage-limit and recovery classification", () => {
  const raw = toCodexUserFacingErrorMessage({ message: "usage_limit_exceeded" });
  applyRuntimeLocale("ko");
  expect(toCodexUserFacingErrorMessage({ message: "usage_limit_exceeded" })).toBe(raw);
  expect(isUsageLimitErrorText(raw)).toBe(true);
  expect(formatProviderErrorDisplay(raw)).toContain("사용량 한도에 도달");
  const notice = parseProviderErrorNotice("[error] model is overloaded\nRetry later, or choose another model before resuming.");
  expect(notice?.capacityFailure).toBe(true);
  expect(formatProviderErrorDisplay(notice!.guidance)).toContain("나중에 다시 시도");
  expect(formatProviderErrorDisplay("provider original output: user model name")).toBe("provider original output: user model name");
});

test("known Claude limits and system wrappers translate whole messages without rewriting provider content", () => {
  applyRuntimeLocale("ko");
  expect(formatProviderErrorDisplay("Rate limit reached (5-hour limit). Resets at unknown. Extra usage credits are also exhausted.")).toBe("5시간 한도에 도달했습니다. 알 수 없는 시간에 초기화됩니다. 추가 사용 크레딧도 모두 소진되었습니다.");
  expect(formatProviderErrorDisplay("Approaching weekly Opus limit (95% used). Consider pacing requests. Extra usage credits are covering the overflow.")).toBe("Opus 주간 한도에 가까워지고 있습니다(95% 사용). 요청 간격을 늘려 주세요. 초과 사용량은 추가 사용 크레딧으로 처리하고 있습니다.");
  expect(formatSystemEventDisplay("Compacting conversation context…")).not.toContain("Compacting");
  expect(formatSystemEventDisplay("Sending request to model…")).toBe("모델에 요청 보내는 중…");
  expect(formatSystemEventDisplay("Subagent progress: provider original summary")).toBe("하위 에이전트 진행 상황: provider original summary");
  expect(formatSystemEventDisplay("Plugin install failed: user-plugin — provider error")).toBe("플러그인 설치 실패: user-plugin — provider error");
});

test("Claude mode observation and fallback notices translate without changing native mode identifiers", () => {
  const transition = "Claude permission mode changed from auto to default.";
  applyRuntimeLocale("en");
  expect(formatSystemEventDisplay(transition)).toBe(transition);
  applyRuntimeLocale("ko");
  expect(formatSystemEventDisplay(transition)).toBe("Claude 권한 모드가 auto에서 default 모드로 변경되었습니다.");
  expect(formatSystemEventDisplay("Auto isn't available right now; Claude will ask before actions.")).toBe("현재 Auto를 사용할 수 없어 Claude가 작업 전에 승인을 요청합니다.");
  expect(formatSystemEventDisplay("Auto isn't available for this model; Claude will ask before actions.")).toBe("이 모델에서는 Auto를 사용할 수 없어 Claude가 작업 전에 승인을 요청합니다.");
  expect(formatSystemEventDisplay("provider original permission mode output")).toBe("provider original permission mode output");
});

test("progress and activity use localized notices without rewriting messages or provider prose", () => {
  for (const content of ["Claude transcript writes lost.", "Claude settings writes lost.",
    "Claude transcript and settings writes lost.", "Context compacted", "Custom provider notice."]) {
    const messages: ChatMessage[] = [{
      role: "assistant", id: "answer", providerId: "claude-code", model: "sonnet",
      content: "Done", parts: [{ type: "text", text: "Done" }, { type: "system_event", content }],
    }];
    for (const locale of ["ko", "en"] as const) {
      applyRuntimeLocale(locale);
      const expected = content === "Custom provider notice." ? content : formatSystemEventDisplay(content);
      const progress = stepsFromMessages(messages, { live: false });
      expect(progress.steps[0]?.text).toBe(expected);
      expect(progress.result).toBe("Done");
      const summary = buildTaskExecutionSummary({ providerId: "claude-code", taskId: "test", messages });
      expect(summary.latestActivity.value?.label).toBe(expected);
      expect(messages[0]!.parts.at(-1)).toEqual({ type: "system_event", content });
    }
  }
});
