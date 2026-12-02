import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ShelfProviderSwitch,
  describeProviderSwitch,
} from "@/components/session/composer-shelf/ShelfProviderSwitch";
import { selectComposerShelfRows } from "@/components/session/composer-shelf/composer-shelf.utils";
import { buildBoundedHistory, planBoundedHistory } from "@/lib/providers/bounded-history";
import { buildCanonicalConversationRequest } from "@/lib/providers/canonical-request";
import { requireCompactResumeSession } from "@/lib/providers/native-compaction";
import { buildProviderTurnPrompt } from "@/lib/providers/provider-request-translators";
import { buildProviderSwitchPreview, resolveLatestReplyProvider } from "@/lib/providers/provider-switch-preview";
import type { ProviderId } from "@/lib/providers/provider.types";
import type { ChatMessage } from "@/types/chat";

function message(id: string, role: "user" | "assistant", providerId: ProviderId | "user", content: string): ChatMessage {
  return { id, role, model: role === "user" ? "user" : "model", providerId, content, parts: [] };
}

/** A conversation of `pairs` exchanges with Claude, then one with Codex. */
function conversation(pairs: number, size = 40): ChatMessage[] {
  const messages: ChatMessage[] = [];
  for (let index = 0; index < pairs; index += 1) {
    messages.push(message(`u${index}`, "user", "user", `Request ${index} ${"x".repeat(size)}`));
    messages.push(message(`a${index}`, "assistant", "claude-code", `Answer ${index} ${"y".repeat(size)}`));
  }
  messages.push(message("u-codex", "user", "user", "Switch to Codex for this part."));
  messages.push(message("a-codex", "assistant", "codex", "Codex did it."));
  return messages;
}

/** The replay section of the prompt the real translator builds for the next message. */
function replaySection(messages: ChatMessage[], providerId: ProviderId, resume?: { nativeSessionId: string; syncedThroughMessageId?: string }) {
  const prompt = buildProviderTurnPrompt({
    providerId,
    prompt: "next",
    conversation: buildCanonicalConversationRequest({
      turnId: "t", taskId: "task", workspaceId: "ws", providerId, history: messages, userInput: "next",
      nativeSessionId: resume?.nativeSessionId ?? null, syncedThroughMessageId: resume?.syncedThroughMessageId ?? null,
    }),
  });
  // Sections are "[Header]", a blank line, then the body; a blank line separates sections.
  const header = "[Task Shared Context]\n\n";
  const start = prompt.indexOf(header);
  if (start < 0) return null;
  const rest = prompt.slice(start + header.length);
  const next = rest.indexOf("\n\n[Current User Input]");
  return next >= 0 ? rest.slice(0, next) : rest;
}

describe("bounded history plan", () => {
  test("says what it kept, left out and shortened, with the same text the prompt uses", () => {
    const small = [{ role: "user", text: "a" }, { role: "assistant", text: "b" }];
    expect(planBoundedHistory({ messages: small })).toMatchObject({ keptMessages: 2, omittedMessages: 0, overflowed: false });
    const big = Array.from({ length: 60 }, (_, index) => ({ role: index % 2 ? "assistant" : "user", text: `${index} ${"z".repeat(600)}` }));
    const plan = planBoundedHistory({ messages: big });
    expect(plan.text).toBe(buildBoundedHistory({ messages: big }));
    expect(plan.overflowed).toBe(true);
    expect(plan.keptMessages + plan.omittedMessages).toBe(60);
    expect(plan.omittedMessages).toBeGreaterThan(0);
    expect(plan.text.length).toBeLessThanOrEqual(12_000);
  });
});

describe("provider switch preview", () => {
  test("is shown only when the next message goes to another provider than the last reply", () => {
    const messages = conversation(2);
    expect(resolveLatestReplyProvider(messages)).toBe("codex");
    expect(buildProviderSwitchPreview({ messages, toProviderId: "codex", resume: null })).toBeNull();
    expect(buildProviderSwitchPreview({ messages: [message("u", "user", "user", "hi")], toProviderId: "codex", resume: null })).toBeNull();
    expect(buildProviderSwitchPreview({ messages, toProviderId: "claude-code", resume: null })).not.toBeNull();
  });

  test("a provider new to the task gets the whole conversation, bounded, exactly as the prompt does", () => {
    const messages = conversation(40, 300);
    const preview = buildProviderSwitchPreview({ messages, toProviderId: "cursor", resume: null })!;
    expect(preview).toMatchObject({ fromProviderId: "codex", toProviderId: "cursor", session: "fresh", totalMessages: messages.length, overflowed: true });
    expect(preview.omittedMessages).toBeGreaterThan(0);
    expect(replaySection(messages, "cursor")?.length).toBe(preview.chars);
  });

  test("a provider coming back resumes its session and gets only what happened since its last sync", () => {
    const messages = conversation(3);
    const preview = buildProviderSwitchPreview({
      messages,
      toProviderId: "claude-code",
      resume: { nativeSessionId: "claude-session", syncedThroughMessageId: "a2" },
    })!;
    expect(preview).toMatchObject({ session: "resume", totalMessages: 2, keptMessages: 2, omittedMessages: 0, overflowed: false });
    expect(replaySection(messages, "claude-code", { nativeSessionId: "claude-session", syncedThroughMessageId: "a2" })?.length).toBe(preview.chars);
  });

  test("a provider command after a switch goes as typed, with no excerpt, exactly as the prompt does", () => {
    const messages = conversation(3);
    const input = "/compact keep the API notes";
    const preview = buildProviderSwitchPreview({ messages, toProviderId: "claude-code", resume: null, userInput: input })!;
    expect(preview).toMatchObject({ command: "/compact", totalMessages: 0, keptMessages: 0, chars: 0 });
    // The real prompt for the same input is the command alone.
    expect(buildProviderTurnPrompt({
      providerId: "claude-code",
      prompt: input,
      conversation: buildCanonicalConversationRequest({
        turnId: "t", taskId: "task", workspaceId: "ws", providerId: "claude-code", history: messages, userInput: input,
      }),
    })).toBe(input);
    const lines = describeProviderSwitch(preview, 2).join(" ");
    expect(lines).toContain("A provider command goes as typed, with no part of this task's conversation and no handoff record, only when it is the whole input. When Stave has agent instructions to deliver to the session first, they are sent ahead of it, and the command can then travel as a normal message together with the handoff record and an excerpt of the conversation.");
    expect(lines).not.toContain("handoff record first");
    // No saved session, so there is no other session the command could have been meant for.
    expect(lines).not.toContain("The session is chosen when you send.");
    // With a saved session the runtime can still fail to resume it. Claude and Codex then refuse
    // `/compact` before sending it (`requireCompactResumeSession`), so the notice must not say it runs.
    const resumeOf = (history: typeof messages) => ({ nativeSessionId: "saved", syncedThroughMessageId: history.at(-1)!.id });
    const asTyped = "A provider command goes as typed, with no part of this task's conversation and no handoff record, only when it is the whole input. When Stave has agent instructions to deliver to the session first, they are sent ahead of it, and the command can then travel as a normal message together with the handoff record and an excerpt of the conversation.";
    const compactRefused = "The session is chosen when you send. If the saved one cannot be resumed, for example after an MCP configuration change, /compact is not sent: a new session has no conversation to compact.";
    const runsInNewSession = "The session is chosen when you send. If a new one starts instead, for example after an MCP configuration change, the command goes to that session.";
    const resumed = buildProviderSwitchPreview({ messages, toProviderId: "claude-code", userInput: input, resume: resumeOf(messages) })!;
    expect(resumed).toMatchObject({ command: "/compact", session: "resume" });
    expect(describeProviderSwitch(resumed, 2)).toEqual(["It resumes the session it had for this task.", asTyped, compactRefused]);
    expect(() => requireCompactResumeSession(input, null)).toThrow();
    const claudeLast = messages.slice(0, -2);
    const toCodex = buildProviderSwitchPreview({ messages: claudeLast, toProviderId: "codex", userInput: input, resume: resumeOf(claudeLast) })!;
    expect(describeProviderSwitch(toCodex, 2).at(-1)).toBe(compactRefused);
    // Another command goes to the new session, and so does `/compact` on a provider without that guard.
    const otherCommand = buildProviderSwitchPreview({ messages, toProviderId: "claude-code", userInput: "/review the diff", resume: resumeOf(messages) })!;
    expect(describeProviderSwitch(otherCommand, 2)).toEqual(["It resumes the session it had for this task.", asTyped, runsInNewSession]);
    const toCursor = buildProviderSwitchPreview({ messages, toProviderId: "cursor", userInput: input, resume: resumeOf(messages) })!;
    expect(describeProviderSwitch(toCursor, 2).at(-1)).toBe(runsInNewSession);
    // Every runtime has its own way of putting instructions ahead of the input (the ACP runtime prefixes
    // undelivered agent instructions, Codex prefixes a refresh block on a resumed thread), and the preview
    // cannot see whether one applies. So every provider gets the same conditional statement, never a promise
    // that the command goes alone.
    for (const providerId of ["claude-code", "codex", "cursor", "kiro", "opencode"] as const) {
      const history = providerId === "codex" ? claudeLast : messages;
      const target = buildProviderSwitchPreview({ messages: history, toProviderId: providerId, userInput: "/review the diff", resume: null })!;
      expect(describeProviderSwitch(target, 2)).toEqual(["It starts its own session: it has not worked on this task before.", asTyped]);
      const targetHtml = renderToStaticMarkup(createElement(ShelfProviderSwitch, { preview: target, workspaceId: "ws", taskId: "task" }));
      expect(targetHtml).toContain("/review goes as typed unless agent instructions go first");
      expect(targetHtml).not.toContain("without this task");
    }
    const html = renderToStaticMarkup(createElement(ShelfProviderSwitch, { preview, workspaceId: "ws", taskId: "task" }));
    expect(html).toContain("/compact goes as typed unless agent instructions go first");
    // Ordinary text still carries the excerpt.
    const text = buildProviderSwitchPreview({ messages, toProviderId: "claude-code", resume: null, userInput: "Please continue" })!;
    expect(text.command).toBeUndefined();
    expect(text.chars).toBeGreaterThan(0);
  });

  test("what the notice says travels matches the prompt: text, or a summary of parts for a message without text", () => {
    const prompt = (messages: ChatMessage[]) => buildProviderTurnPrompt({
      providerId: "cursor",
      prompt: "next",
      conversation: buildCanonicalConversationRequest({
        turnId: "t", taskId: "task", workspaceId: "ws", providerId: "cursor", history: messages, userInput: "next",
      }),
    });
    // A reply with text: its tool call and output stay behind.
    const withText = conversation(2);
    withText[1] = { ...withText[1]!, parts: [{ type: "tool_use", toolUseId: "t0", toolName: "Bash", input: "{}", output: "HIDDEN_OUTPUT", state: "output-available" }] };
    expect(prompt(withText)).not.toContain("HIDDEN_OUTPUT");
    const textOnly = describeProviderSwitch(buildProviderSwitchPreview({ messages: withText, toProviderId: "cursor", resume: null })!);
    expect(textOnly).toContain("Messages travel as their text: their tool calls, images and attached files stay behind.");
    // A reply without text travels as a summary of its parts, tool output included.
    const withoutText = conversation(2);
    withoutText.splice(2, 0, {
      id: "a-tools", role: "assistant", model: "m", providerId: "claude-code", content: "",
      parts: [{ type: "tool_use", toolUseId: "t1", toolName: "Bash", input: "{}", output: "SENT_OUTPUT", state: "output-available" }],
    });
    expect(prompt(withoutText)).toContain("SENT_OUTPUT");
    const summarized = describeProviderSwitch(buildProviderSwitchPreview({ messages: withoutText, toProviderId: "cursor", resume: null })!).join(" ");
    expect(summarized).not.toContain("stay behind");
    expect(summarized).toContain("1 message without text travels as a summary of its parts instead: tool calls with their input and output, and images and files by name.");
  });

  test("reads as sentences that say what is kept and what is not", () => {
    const fresh = describeProviderSwitch({
      fromProviderId: "claude-code", toProviderId: "codex", session: "fresh",
      totalMessages: 40, keptMessages: 31, shortenedMessages: 2, omittedMessages: 9, chars: 11_850, maxChars: 12_000, overflowed: true,
    });
    expect(fresh).toEqual([
      "It starts its own session: it has not worked on this task before.",
      "It receives a 11,850-character excerpt of the conversation: 31 of 40 messages.",
      "To fit 12,000 characters, the first request and the latest messages are kept and 9 messages in between are left out.",
      "2 long messages are shortened in the middle.",
      "Messages travel as their text: their tool calls, images and attached files stay behind.",
    ]);
    const resumed = describeProviderSwitch({
      fromProviderId: "codex", toProviderId: "claude-code", session: "resume",
      totalMessages: 2, keptMessages: 2, shortenedMessages: 0, omittedMessages: 0, chars: 180, maxChars: 12_000, overflowed: false,
    });
    expect(resumed).toContain("It receives the 2 messages since it last worked here, 180 characters.");
    expect(resumed).toContain("Nothing is left out.");
    // A saved session is not a guarantee: the runtime can start a new one, and then more is sent.
    const chosenAtSend = "The session is chosen when you send. If a new one starts instead, for example after an MCP configuration change, it receives an excerpt of the loaded conversation.";
    expect(resumed.at(-1)).toBe(chosenAtSend);
    expect(fresh).not.toContain(chosenAtSend);
    expect(describeProviderSwitch({
      fromProviderId: "codex", toProviderId: "claude-code", session: "resume",
      totalMessages: 0, keptMessages: 0, shortenedMessages: 0, omittedMessages: 0, chars: 0, maxChars: 12_000, overflowed: false,
    })).toEqual(["It resumes the session it had for this task.", "It has nothing new to receive.", chosenAtSend]);
    // The handoff record goes with the excerpt, ahead of it, whenever the excerpt is sent.
    const withRecord = describeProviderSwitch({
      fromProviderId: "codex", toProviderId: "claude-code", session: "fresh",
      totalMessages: 2, keptMessages: 2, shortenedMessages: 0, omittedMessages: 0, chars: 180, maxChars: 12_000, overflowed: false,
    }, 2);
    expect(withRecord[1]).toBe("It receives the task's handoff record first: 2 sections.");
    expect(describeProviderSwitch({
      fromProviderId: "codex", toProviderId: "claude-code", session: "fresh",
      totalMessages: 2, keptMessages: 2, shortenedMessages: 0, omittedMessages: 0, chars: 180, maxChars: 12_000, overflowed: false,
    }, 0)[1]).toBe("This task has no handoff record yet.");
    expect(describeProviderSwitch({
      fromProviderId: "codex", toProviderId: "claude-code", session: "resume",
      totalMessages: 0, keptMessages: 0, shortenedMessages: 0, omittedMessages: 0, chars: 0, maxChars: 12_000, overflowed: false,
    }, 2).join(" ")).not.toContain("handoff record");
  });

  test("the shelf says it before a send, not while a turn runs", () => {
    expect(selectComposerShelfRows({ run: null, queueCount: 0, providerSwitch: true })).toEqual(["switch"]);
    expect(selectComposerShelfRows({ run: "turn", queueCount: 1, providerSwitch: true })).toEqual(["run", "queue"]);
    expect(selectComposerShelfRows({ run: null, queueCount: 0, accountBlocked: true, providerSwitch: true })).toEqual(["account", "switch"]);
    const html = renderToStaticMarkup(createElement(ShelfProviderSwitch, {
      preview: {
        fromProviderId: "claude-code", toProviderId: "codex", session: "fresh",
        totalMessages: 4, keptMessages: 4, shortenedMessages: 0, omittedMessages: 0, chars: 420, maxChars: 12_000, overflowed: false,
      },
    }));
    expect(html).toContain("Switching to Codex");
    expect(html).toContain("a new session with a 420-character excerpt of this task");
    expect(html).toContain("What it receives");
  });
});
