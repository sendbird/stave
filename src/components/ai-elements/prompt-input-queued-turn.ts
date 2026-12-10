import { i18n } from "@/i18n/runtime";
import {
  getProviderLabel,
  toHumanModelName,
} from "@/lib/providers/model-catalog";
import type { ProviderId } from "@/lib/providers/provider.types";
import type { PromptDraftQueuedTurn } from "@/types/chat";
import type { ModelSelectorOption } from "./model-selector.utils";

type QueuedTurnTarget = Pick<
  PromptDraftQueuedTurn,
  "providerId" | "model" | "autoRouting"
>;
type ComposerSelection = Pick<
  ModelSelectorOption,
  "providerId" | "model" | "label" | "isAuto"
>;

function normalizeModelId(model?: string) {
  return model?.trim().toLowerCase() ?? "";
}

function findModelOptionLabel(args: {
  providerId: ProviderId;
  model: string;
  modelOptions?: readonly Pick<
    ModelSelectorOption,
    "providerId" | "model" | "label"
  >[];
}) {
  const model = normalizeModelId(args.model);
  return (
    args.modelOptions?.find(
      (option) =>
        option.providerId === args.providerId &&
        normalizeModelId(option.model) === model,
    )?.label ??
    (model === "" || model === "auto"
      ? i18n.t("composer:promptInputQueuedTurn.findModelOptionLabel")
      : toHumanModelName({ model: args.model }))
  );
}

/**
 * "Codex GPT-5.5": the provider, then the model, once. Catalog names often
 * carry the provider already ("Claude Opus 5.5"), so the prefix is only added
 * when the model label does not start with it.
 */
function withProviderLabel(providerId: ProviderId, modelLabel: string) {
  const providerLabel = getProviderLabel({ providerId });
  const label = modelLabel.trim();
  const lowerLabel = label.toLowerCase();
  const lowerProvider = providerLabel.toLowerCase();
  if (
    lowerLabel === lowerProvider ||
    lowerLabel.startsWith(`${lowerProvider} `)
  ) {
    return label;
  }
  return `${providerLabel} ${label}`;
}

function staveAutoLabel() {
  return i18n.t("composer:promptInputQueuedTurn.staveAuto");
}

export function formatQueuedTurnTargetLabel(args: {
  queuedTurn: QueuedTurnTarget;
  modelOptions?: readonly Pick<
    ModelSelectorOption,
    "providerId" | "model" | "label"
  >[];
}) {
  if (args.queuedTurn.autoRouting) {
    return staveAutoLabel();
  }
  if (!args.queuedTurn.providerId) {
    return null;
  }
  const modelLabel = findModelOptionLabel({
    providerId: args.queuedTurn.providerId,
    model: args.queuedTurn.model ?? "",
    modelOptions: args.modelOptions,
  });
  return withProviderLabel(args.queuedTurn.providerId, modelLabel);
}

export function formatComposerSelectionLabel(args: {
  selection: ComposerSelection;
}) {
  if (args.selection.isAuto) {
    return staveAutoLabel();
  }
  return withProviderLabel(args.selection.providerId, args.selection.label);
}

export function queuedTurnMismatchesComposer(args: {
  queuedTurn: QueuedTurnTarget;
  selection: ComposerSelection;
}) {
  if (args.queuedTurn.autoRouting) {
    return args.selection.isAuto !== true;
  }
  if (!args.queuedTurn.providerId) {
    return false;
  }
  if (args.selection.isAuto) {
    return true;
  }
  return (
    args.queuedTurn.providerId !== args.selection.providerId ||
    normalizeModelId(args.queuedTurn.model) !==
      normalizeModelId(args.selection.model)
  );
}

export function describeQueuedTurnDispatch(args: {
  queuedTurn: QueuedTurnTarget;
  selection: ComposerSelection;
  modelOptions?: readonly Pick<
    ModelSelectorOption,
    "providerId" | "model" | "label"
  >[];
}) {
  const targetLabel = formatQueuedTurnTargetLabel({
    queuedTurn: args.queuedTurn,
    modelOptions: args.modelOptions,
  });
  const composerLabel = formatComposerSelectionLabel({
    selection: args.selection,
  });
  const mismatchesComposer = queuedTurnMismatchesComposer({
    queuedTurn: args.queuedTurn,
    selection: args.selection,
  });
  const caption = targetLabel
    ? mismatchesComposer
      ? i18n.t("composer:promptInputQueuedTurn.caption", { value1: targetLabel, value2: composerLabel })
      : i18n.t("composer:promptInputQueuedTurn.caption2", { value1: targetLabel })
    : i18n.t("composer:promptInputQueuedTurn.caption3");
  return {
    targetLabel,
    composerLabel,
    mismatchesComposer,
    caption,
  };
}
