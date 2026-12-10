import { afterEach, describe, expect, test } from "bun:test";
import { i18n } from "@/i18n/runtime";
import {
  describeQueuedTurnDispatch,
  formatComposerSelectionLabel,
  formatQueuedTurnTargetLabel,
} from "@/components/ai-elements/prompt-input-queued-turn";
import type { ModelSelectorOption } from "@/components/ai-elements/model-selector";

const cursorAuto: ModelSelectorOption = {
  key: "cursor:auto",
  providerId: "cursor",
  model: "auto",
  label: "Auto",
  available: true,
};

const claudeOpus: ModelSelectorOption = {
  key: "claude-code:claude-opus-4-6",
  providerId: "claude-code",
  model: "claude-opus-4-6",
  label: "Opus 4.6",
  available: true,
};

const staveAuto: ModelSelectorOption = {
  key: "auto",
  providerId: "claude-code",
  model: "",
  label: "Auto",
  isAuto: true,
  available: true,
};

describe("queued turn dispatch labels", () => {
  test("names the pinned provider and model", () => {
    expect(
      formatQueuedTurnTargetLabel({
        queuedTurn: { providerId: "cursor", model: "auto" },
        modelOptions: [cursorAuto, claudeOpus],
      }),
    ).toBe("Cursor Auto");
  });

  test("warns when the composer selection no longer matches the queue", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: { providerId: "cursor", model: "auto" },
        selection: claudeOpus,
        modelOptions: [cursorAuto, claudeOpus],
      }),
    ).toEqual({
      targetLabel: "Cursor Auto",
      composerLabel: "Claude Opus 4.6",
      mismatchesComposer: true,
      caption: "Sends as Cursor Auto, not Claude Opus 4.6",
    });
  });

  test("stays quiet when the composer still matches the queued target", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: { providerId: "cursor", model: "auto" },
        selection: cursorAuto,
        modelOptions: [cursorAuto],
      }).caption,
    ).toBe("Sends as Cursor Auto");
  });

  test("treats Stave Auto as a different selection than a pinned provider", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: { providerId: "cursor", model: "auto" },
        selection: staveAuto,
        modelOptions: [cursorAuto],
      }).mismatchesComposer,
    ).toBe(true);
  });

  test("keeps legacy queue items on the task model", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: {},
        selection: claudeOpus,
        modelOptions: [claudeOpus],
      }),
    ).toMatchObject({
      targetLabel: null,
      mismatchesComposer: false,
      caption: "Sends with the task's current model",
    });
  });

  test("labels a Stave Auto queue item without calling it Cursor Auto", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: { autoRouting: true },
        selection: staveAuto,
        modelOptions: [cursorAuto],
      }),
    ).toEqual({
      targetLabel: "Stave Auto",
      composerLabel: "Stave Auto",
      mismatchesComposer: false,
      caption: "Sends as Stave Auto",
    });
  });

  test("warns when the composer left Stave Auto after the item was queued", () => {
    expect(
      describeQueuedTurnDispatch({
        queuedTurn: { autoRouting: true },
        selection: claudeOpus,
        modelOptions: [claudeOpus],
      }).caption,
    ).toBe("Sends as Stave Auto, not Claude Opus 4.6");
  });
});

// Catalog names already lead with the provider ("Claude Opus 5.5"); the
// caption must not repeat it.
const claudeOpusCatalog: ModelSelectorOption = {
  key: "claude-code:claude-opus-5-5",
  providerId: "claude-code",
  model: "claude-opus-5-5",
  label: "Claude Opus 5.5",
  available: true,
};

const codexGpt: ModelSelectorOption = {
  key: "codex:gpt-5.5",
  providerId: "codex",
  model: "gpt-5.5",
  label: "GPT-5.5",
  available: true,
};

describe("queued turn captions name each model once", () => {
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  const cases: {
    name: string;
    queuedTurn: Parameters<typeof describeQueuedTurnDispatch>[0]["queuedTurn"];
    selection: ModelSelectorOption;
    caption: string;
  }[] = [
    {
      name: "Codex queued, Claude selected",
      queuedTurn: { providerId: "codex", model: "gpt-5.5" },
      selection: claudeOpusCatalog,
      caption: "Sends as Codex GPT-5.5, not Claude Opus 5.5",
    },
    {
      name: "Claude queued, Codex selected",
      queuedTurn: { providerId: "claude-code", model: "claude-opus-5-5" },
      selection: codexGpt,
      caption: "Sends as Claude Opus 5.5, not Codex GPT-5.5",
    },
    {
      name: "Claude queued, Claude selected",
      queuedTurn: { providerId: "claude-code", model: "claude-opus-5-5" },
      selection: claudeOpusCatalog,
      caption: "Sends as Claude Opus 5.5",
    },
    {
      name: "Auto queued, Claude selected",
      queuedTurn: { autoRouting: true },
      selection: claudeOpusCatalog,
      caption: "Sends as Stave Auto, not Claude Opus 5.5",
    },
    {
      name: "Codex queued, Auto selected",
      queuedTurn: { providerId: "codex", model: "gpt-5.5" },
      selection: staveAuto,
      caption: "Sends as Codex GPT-5.5, not Stave Auto",
    },
    {
      name: "Auto queued, Auto selected",
      queuedTurn: { autoRouting: true },
      selection: staveAuto,
      caption: "Sends as Stave Auto",
    },
  ];

  for (const testCase of cases) {
    test(testCase.name, () => {
      const result = describeQueuedTurnDispatch({
        queuedTurn: testCase.queuedTurn,
        selection: testCase.selection,
        modelOptions: [claudeOpusCatalog, codexGpt],
      });
      expect(result.caption).toBe(testCase.caption);
      expect(result.caption).not.toMatch(/\b(Claude|Codex) \1\b/);
    });
  }

  test("a queued model missing from the options still names its provider once", () => {
    expect(
      formatQueuedTurnTargetLabel({
        queuedTurn: { providerId: "claude-code", model: "claude-opus-5-5" },
        modelOptions: [],
      }),
    ).toBe("Claude Opus 5.5");
  });

  test("a model label that only starts with the provider's letters keeps the prefix", () => {
    expect(
      formatComposerSelectionLabel({
        selection: { ...codexGpt, label: "Codexy 1" },
      }),
    ).toBe("Codex Codexy 1");
  });

  test("the Auto label and caption come from the locale", async () => {
    await i18n.changeLanguage("ko");
    const result = describeQueuedTurnDispatch({
      queuedTurn: { providerId: "codex", model: "gpt-5.5" },
      selection: claudeOpusCatalog,
      modelOptions: [claudeOpusCatalog, codexGpt],
    });
    expect(result.caption).toBe("Claude Opus 5.5 대신 Codex GPT-5.5 모델로 전송");
    expect(
      formatComposerSelectionLabel({ selection: staveAuto }),
    ).toBe(i18n.t("composer:promptInputQueuedTurn.staveAuto"));
  });
});
