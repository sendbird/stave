import { TarsBatchInputSchema } from "../../../src/lib/tars/batch";
import { TarsUndoActionInputSchema } from "../../../src/lib/tars/action-undo";
import { ipcMain } from "electron";
import { z } from "zod";
import {
  TARS_IPC, CreateTarsResponsibilityInputSchema,
  UpdateTarsIdentityInputSchema,
} from "../../../src/lib/tars/types";
import { invokeHostService } from "../host-service-client";
import { getTarsConversationService } from "../tars-conversation-instance";
import { ensureTarsEventBridge } from "../tars-events";
import {
  TarsActInputSchema, TarsAnswerInputSchema, TarsDismissInputSchema, TarsConversationSettingsSchema, CancelTarsMessageInputSchema, GetTarsConversationInputSchema,
  TarsMessageInputSchema, TarsReprioritizeInputSchema, tarsMessageView,
} from "../../../src/lib/tars/conversation";
import { TarsPublishInputSchema, TarsPublishPreviewInputSchema } from "../../../src/lib/tars/publication";
import { TarsBriefInputSchema } from "../../../src/lib/tars/brief";
import { TarsUsageInputSchema, TarsUsageReportSchema } from "../../../src/lib/tars/usage";
import { SaveTarsComposerDraftInputSchema } from "../../../src/lib/tars/composer-draft";
import { TarsAttachmentInputSchema } from "../../../src/lib/tars/attachment-image";
import { TarsClearInputSchema, TarsUndoClearInputSchema, TarsViewSettingsSchema } from "../../../src/lib/tars/clearing";
import { TarsAwayStateSchema } from "../../../src/lib/tars/away-state";
import { TarsSuggestInputSchema, TarsSuggestResultSchema } from "../../../src/lib/tars/suggestion-generation";
import { parseTarsProfileScope, type TarsProfileScope } from "../../../src/lib/tars/profile-id";
import { TARS_PROFILE_IPC, TarsProfileListSchema, TarsProfileResultSchema } from "../../../src/lib/tars/profiles";

/**
 * Every Tars request may carry the profile it acts on as a second argument
 * (`TarsProfileScope`), beside its own input. A request that names a work is
 * then refused when the work belongs to another profile.
 */
async function requireProfileWork(scope: TarsProfileScope, responsibilityId: string) {
  if (!scope.profileId) return;
  // Loaded on first use, so registering these handlers does not load main's persistence module.
  const { assertTarsProfileWork } = await import("../tars-profile-instance");
  await assertTarsProfileWork(scope, responsibilityId);
}

async function profiles() {
  const { getTarsProfileService } = await import("../tars-profile-instance");
  return getTarsProfileService();
}

/** Only the interactive application can enroll responsibilities; no task MCP grant exposes this API. */
export function registerTarsHandlers() {
  ensureTarsEventBridge();
  // Profiles are created and changed only here, by the user's own request; no planner action reaches these.
  ipcMain.handle(TARS_PROFILE_IPC.list, async (_event, input: unknown) => TarsProfileListSchema.parse((await profiles()).list(input)));
  ipcMain.handle(TARS_PROFILE_IPC.create, async (_event, input: unknown) => TarsProfileResultSchema.parse((await profiles()).create(input)));
  ipcMain.handle(TARS_PROFILE_IPC.update, async (_event, input: unknown) => TarsProfileResultSchema.parse((await profiles()).update(input)));
  ipcMain.handle(TARS_PROFILE_IPC.archive, async (_event, input: unknown) => TarsProfileResultSchema.parse((await profiles()).archive(input)));
  ipcMain.handle(TARS_PROFILE_IPC.restore, async (_event, input: unknown) => TarsProfileResultSchema.parse((await profiles()).restore(input)));
  ipcMain.handle(TARS_PROFILE_IPC.reorder, async (_event, input: unknown) => TarsProfileListSchema.parse((await profiles()).reorder(input)));
  ipcMain.handle(TARS_IPC.batch, (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsBatchInputSchema.parse(rawInput);
    const { profileId } = parseTarsProfileScope(rawScope);
    return invokeHostService("tars.batch", profileId ? { ...input, profileId } : input);
  });
  ipcMain.handle(TARS_IPC.batches, () => invokeHostService("tars.batches", undefined));
  ipcMain.handle(TARS_IPC.configureConversation, async (_event, rawInput: unknown) => {
    const input = TarsConversationSettingsSchema.parse(rawInput);
    return (await getTarsConversationService()).configureConversation(input);
  });
  ipcMain.handle(TARS_IPC.sendMessage, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsMessageInputSchema.parse(rawInput);
    const { profileId } = parseTarsProfileScope(rawScope);
    // The window gets the saved message back with attachment summaries; the content stays here for the planner.
    return tarsMessageView((await getTarsConversationService()).sendMessage(input, profileId));
  });
  ipcMain.handle(TARS_IPC.getConversation, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = GetTarsConversationInputSchema.parse(rawInput === undefined ? {} : rawInput);
    return (await getTarsConversationService()).getConversation(input, parseTarsProfileScope(rawScope).profileId);
  });
  ipcMain.handle(TARS_IPC.getDraft, async (_event, rawInput: unknown, rawScope: unknown) => {
    z.undefined().parse(rawInput ?? undefined);
    return (await getTarsConversationService()).getDraft(parseTarsProfileScope(rawScope).profileId);
  });
  ipcMain.handle(TARS_IPC.saveDraft, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = SaveTarsComposerDraftInputSchema.parse(rawInput);
    (await getTarsConversationService()).saveDraft(input, parseTarsProfileScope(rawScope).profileId);
  });
  // Single, profile-scoped previews. The conversation feed carries summaries only.
  ipcMain.handle(TARS_IPC.getAttachmentImage, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).getAttachmentImage(TarsAttachmentInputSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  ipcMain.handle(TARS_IPC.getAttachmentFile, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).getAttachmentFile(TarsAttachmentInputSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  ipcMain.handle(TARS_IPC.cancelMessage, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = CancelTarsMessageInputSchema.parse(rawInput);
    return tarsMessageView(await (await getTarsConversationService()).cancelMessage(input, parseTarsProfileScope(rawScope).profileId));
  });
  // Clearing hides views only; main checks a confirmed proposal against the saved one and settles both together.
  ipcMain.handle(TARS_IPC.clear, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).clear(TarsClearInputSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  ipcMain.handle(TARS_IPC.undoClear, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).undoClear(TarsUndoClearInputSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  ipcMain.handle(TARS_IPC.configureView, async (_event, rawInput: unknown) =>
    (await getTarsConversationService()).configureView(TarsViewSettingsSchema.parse(rawInput)));
  // When the user last saw the conversation, and the summary on screen. View state only: it changes no work and is never announced.
  ipcMain.handle(TARS_IPC.getAway, async (_event, rawInput: unknown, rawScope: unknown) => {
    z.undefined().parse(rawInput ?? undefined);
    return (await getTarsConversationService()).getAway(parseTarsProfileScope(rawScope).profileId);
  });
  ipcMain.handle(TARS_IPC.saveAway, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).saveAway(TarsAwayStateSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  // An answer names a saved decision and an option index; main reads the option and controls go to the host's act path.
  ipcMain.handle(TARS_IPC.answer, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsAnswerInputSchema.parse(rawInput);
    return (await getTarsConversationService()).answerDecision(input, parseTarsProfileScope(rawScope).profileId);
  });
  // A dismissal names a saved decision only; main checks that it waits and records it. Nothing reaches the host.
  ipcMain.handle(TARS_IPC.dismissDecision, async (_event, rawInput: unknown, rawScope: unknown) =>
    (await getTarsConversationService()).dismissDecision(TarsDismissInputSchema.parse(rawInput), parseTarsProfileScope(rawScope).profileId));
  // The snapshot is every profile's work together, each row naming its profile: Bridge, notifications and the sidebar count read all of it.
  ipcMain.handle(TARS_IPC.get, (_event, input: unknown) => {
    z.undefined().parse(input);
    return invokeHostService("tars.invoke", { action: "get", args: undefined });
  });
  ipcMain.handle(TARS_IPC.create, (_event, rawInput: unknown, rawScope: unknown) => {
    const input = CreateTarsResponsibilityInputSchema.parse(rawInput);
    const { profileId } = parseTarsProfileScope(rawScope);
    return invokeHostService("tars.invoke", { action: "create", args: profileId && !input.profileId ? { ...input, profileId } : input });
  });
  // Clicks enter the host's admitted control path; there is no direct state write.
  ipcMain.handle(TARS_IPC.act, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsActInputSchema.parse(rawInput);
    await requireProfileWork(parseTarsProfileScope(rawScope), input.responsibilityId);
    return invokeHostService("tars.act", input);
  });
  // The card repeats the shown base for comparison. The host still derives the actual target.
  ipcMain.handle(TARS_IPC.publish, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsPublishInputSchema.parse(rawInput);
    await requireProfileWork(parseTarsProfileScope(rawScope), input.responsibilityId);
    return invokeHostService("tars.publish", input);
  });
  ipcMain.handle(TARS_IPC.publishPreview, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsPublishPreviewInputSchema.parse(rawInput);
    await requireProfileWork(parseTarsProfileScope(rawScope), input.responsibilityId);
    return invokeHostService("tars.publish-preview", input);
  });
  ipcMain.handle(TARS_IPC.undoAction, (_event, input: unknown, rawScope: unknown) =>
    invokeHostService("tars.undo-action", { ...TarsUndoActionInputSchema.parse(input), ...parseTarsProfileScope(rawScope) }));
  // A queue move from the tray takes the host's reprioritize admission; there is no direct priority write.
  ipcMain.handle(TARS_IPC.reprioritize, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsReprioritizeInputSchema.parse(rawInput);
    await requireProfileWork(parseTarsProfileScope(rawScope), input.responsibilityId);
    return invokeHostService("tars.reprioritize", input);
  });
  // A brief names one responsibility; its saved message can be long, so it is read on demand instead of riding on every snapshot.
  ipcMain.handle(TARS_IPC.getBrief, async (_event, rawInput: unknown, rawScope: unknown) => {
    const input = TarsBriefInputSchema.parse(rawInput);
    await requireProfileWork(parseTarsProfileScope(rawScope), input.responsibilityId);
    return invokeHostService("tars.brief", input);
  });
  // Usage is read on demand from saved turn rows; nothing is written and nothing is estimated.
  ipcMain.handle(TARS_IPC.getUsage, async (_event, rawInput: unknown) => {
    const input = TarsUsageInputSchema.parse(rawInput);
    // Loaded on first use, so registering these handlers does not load main's persistence module.
    const { getTarsUsageReport } = await import("../tars-usage-instance");
    return TarsUsageReportSchema.parse(await getTarsUsageReport(input));
  });
  // Suggestions name only observed facts and a language; main reads the saved model itself and admits one tool-less turn.
  ipcMain.handle(TARS_IPC.suggest, async (_event, rawInput: unknown) => {
    const input = TarsSuggestInputSchema.parse(rawInput);
    // Loaded on first use, like usage, so registering these handlers does not load the run coordinator.
    const { suggestTarsRequests } = await import("../tars-suggestion-instance");
    return TarsSuggestResultSchema.parse(await suggestTarsRequests(input));
  });
  ipcMain.handle(TARS_IPC.updateIdentity, (_event, input: unknown) =>
    invokeHostService("tars.invoke", { action: "updateIdentity", args: UpdateTarsIdentityInputSchema.parse(input) }));
}
