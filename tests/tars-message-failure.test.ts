import { afterEach, describe, expect, test } from "bun:test";
import { i18n } from "@/i18n/runtime";
import { resources } from "@/i18n/resources";
import { describeTarsMessageFailure } from "@/lib/tars/detail";
import { TARS_MESSAGE_FAILURE_TEXT } from "@/lib/tars/conversation";
import { classifyTarsMessageFailure, isTarsModelUnavailableFailure, type TarsMessageFailureKind } from "@/lib/tars/message-failure";
import { describeTarsReasoningFailure } from "../electron/main/tars-planner";

afterEach(async () => { await i18n.changeLanguage("en"); });

const english = resources.en.shell.tars.messageFailure;
const korean = resources.ko.shell.tars.messageFailure;

type Phase = Parameters<typeof describeTarsReasoningFailure>[0];
/** Failure text as the planner saves it: its fixed sentence, the phase, then the cause. */
const saved = (cause: string, phase: Phase = "model") => describeTarsReasoningFailure(phase, new Error(cause));

const CASES: Array<[TarsMessageFailureKind, string, Phase]> = [
  ["tooLong", "The current message exceeds the bounded reasoning context.", "prompt"],
  ["unreadable", "The representative's decision was not readable and had no reply.", "decision"],
  ["unreadable", "The representative returned an empty answer.", "decision"],
  ["signIn", "The provider ended the reasoning turn failed (runtime_failure): Not logged in. Run claude login.", "model"],
  ["signIn", "The provider ended the reasoning turn failed (runtime_failure): 401 Unauthorized: invalid x-api-key", "model"],
  ["usageLimit", "The provider ended the reasoning turn failed (runtime_failure): Claude usage limit reached. Your limit resets at 5pm.", "model"],
  ["usageLimit", "The provider ended the reasoning turn failed (runtime_failure): 429 Too Many Requests", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): There's an issue with the selected model (claude-x). It may not exist or you may not have access to it.", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): The 'gpt-x' model is not supported when using Codex with a ChatGPT account.", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): {\"type\":\"not_found_error\",\"message\":\"model: claude-x\"}", "model"],
  // Periods in a model id are part of its name, not the end of a sentence.
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): The model gpt-6.1-astra does not exist or you do not have access to it.", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): The model `claude-opus-4.1` is not available for this account.", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): Model not found", "model"],
  // A problem with the model's output is not an unavailable model.
  ["other", "The provider ended the reasoning turn failed (runtime_failure): The model response format is not supported.", "model"],
  ["modelUnavailable", "The provider ended the reasoning turn failed (runtime_failure): The model claude-opus-5-5[1m] is not available.", "model"],
  // A setting or output problem that only mentions the model is not an unavailable model.
  ["other", "The provider ended the reasoning turn failed (runtime_failure): The model configuration is invalid.", "model"],
  ["unavailable", "The provider ended the reasoning turn failed (runtime_failure): Provider turn timed out. timeout=300000ms", "model"],
  ["unavailable", "The provider ended the reasoning turn failed (runtime_failure): 529 Overloaded: the model is temporarily unavailable", "model"],
  ["refused", "The provider ended the reasoning turn failed (refusal): The request was refused.", "model"],
  ["other", "The representative could not admit its reasoning turn (rejected).", "admission"],
  // Seen in local use: the first message after switching the conversation model, and two earlier failures.
  ["unreadable", "The representative did not return a JSON decision.", "decision"],
  ["other", "The provider ended the reasoning turn failed (failed): failed to load workspace requirements: invalid data", "model"],
];

describe("why Tars could not answer a message", () => {
  test.each(CASES)("%s from: %s", (kind, cause, phase) => {
    expect(classifyTarsMessageFailure(saved(cause, phase))).toBe(kind);
  });

  test("the planner's own sentence and phase never decide the kind", () => {
    // "Failed at model:" names the phase, not the model; a missing CLI is not an unavailable model.
    expect(classifyTarsMessageFailure(saved("The provider ended the reasoning turn failed (runtime_failure): claude executable not found"))).toBe("other");
    expect(classifyTarsMessageFailure(TARS_MESSAGE_FAILURE_TEXT.reasoningFailed)).toBe("other");
    expect(isTarsModelUnavailableFailure("runtime_failure The model is overloaded.")).toBe(false);
    expect(isTarsModelUnavailableFailure("runtime_failure model_not_found")).toBe(true);
  });

  test.each(CASES)("%s says the reason and a way on, in English and Korean", async (kind, cause, phase) => {
    const message = { error: saved(cause, phase), errorCode: "reasoningFailed" as const };
    const key = kind === "other" ? "reasoningFailed" : kind;
    await i18n.changeLanguage("en");
    const en = describeTarsMessageFailure(message);
    await i18n.changeLanguage("ko");
    const ko = describeTarsMessageFailure(message);
    expect(en).toBe(english[key]);
    expect(ko).toBe(korean[key]);
    // Every kind tells the user what to do next, never only that it failed.
    expect(en).toMatch(/send it again|choose another/i);
    expect(ko).toMatch(/다시 보내|고르세요/);
    // The provider's raw words stay out of the sentence.
    expect(en).not.toContain("runtime_failure");
  });

  test("a message saved before the kinds existed reads the same way from its saved text", async () => {
    await i18n.changeLanguage("en");
    expect(describeTarsMessageFailure({ error: saved("The provider ended the reasoning turn failed (runtime_failure): Not logged in.") })).toBe(english.signIn);
  });
});
