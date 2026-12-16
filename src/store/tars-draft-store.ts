import type { TarsWorkTarget } from "@/lib/tars/selected-work";
import { create } from "zustand";
import {
  TARS_DRAFT_MAX_CHARS, isEmptyTarsComposerDraft, type TarsComposerDraft, type TarsDraftIntakeSnapshot, type TarsIntakeSource,
} from "@/lib/tars/composer-draft";
import { TARS_DEFAULT_PROFILE_ID } from "@/lib/tars/profile-id";
import type { TarsBridgeApi } from "@/lib/tars/types";
import type { AttachmentContext } from "@/lib/providers/attachment-context";

/**
 * The Tars composer draft, outside any component so it outlives the view: a
 * send that settles after the user left Tars still clears (or keeps) the right
 * draft, and coming back shows it at once. The bridge saves it so it survives
 * a restart; without one it lives for this window only.
 *
 * Pinned Markdown is saved with the draft. Other files stay in memory as the
 * user leaves and returns to Tars. An in-flight file read belongs to the draft.
 *
 * Each profile has its own draft. One is in memory at a time: showing another
 * profile saves and sets aside the current draft, files included, and brings
 * back that profile's (`hydrateTarsDraft`).
 */
export interface TarsDraftState extends Omit<TarsComposerDraft, "requestHadAttachments" | "pinnedFiles" | "intake"> {
  /** The files the next send carries, read once when they were attached. Changing them is an edit, like changing the words. */
  attachments: readonly AttachmentContext[];
  /** A Task message imported into this draft, saved and cleared with it. */
  intake: TarsDraftIntake | null;
  /** The saved draft was read (or there is nothing to read); the composer waits for it so typing is never overwritten. */
  ready: boolean;
  /** Files are being read into this draft; every view's composer waits for them, so a send never leaves one behind. */
  reading: boolean;
}

type DraftContent = Omit<TarsDraftState, "ready" | "reading">;

type DraftBody = Pick<DraftContent, "text" | "includeWorkingChanges" | "target" | "requestId" | "attachments" | "savedMarkdown">;

/**
 * The draft as it stood before an import: what cancelling the import puts
 * back. Its request ID too: an unchanged retry of a send that did not come
 * back stays the same request, so the host can still recognise it.
 */
export type TarsDraftBefore = DraftBody;

/**
 * The Task a draft's imported context came from. `targetAtImport` is the work
 * the draft was already set to send to; `choice` is the user's answer when
 * that work and the source differ: `keep` the work, `choose` another (sending
 * waits for an explicit pick). Saved with the draft, so a restart never drops
 * an open question.
 */
export interface TarsDraftIntake {
  source: TarsIntakeSource;
  before: TarsDraftBefore;
  targetAtImport: TarsWorkTarget | undefined;
  choice: "keep" | "choose" | null;
}

type DraftBridge = Pick<TarsBridgeApi, "getDraft" | "saveDraft">;

/** Typing is saved after this pause; leaving the view or the window saves at once. */
export const TARS_DRAFT_SAVE_DELAY_MS = 300;

/** One shared empty list, so a selector on `attachments` keeps its identity while nothing is attached. */
const NO_ATTACHMENTS: readonly AttachmentContext[] = Object.freeze([]);
const EMPTY = { text: "", includeWorkingChanges: false, requestId: null, target: undefined, savedMarkdown: undefined, attachments: NO_ATTACHMENTS, intake: null } satisfies DraftContent;

export const useTarsDraftStore = create<TarsDraftState>(() => ({ ...EMPTY, ready: false, reading: false }));

let bridge: DraftBridge | undefined;
/** The profile whose draft is in memory; null before the first read. */
let owner: string | null = null;
/** The drafts of the profiles shown earlier in this window, as they were left: their unsaved files stay with them. */
const parked = new Map<string, DraftContent>();
let hydrating: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
/** The draft in memory differs from the last successful write. */
let dirty = false;
/** Saves run one after another, so an older write can never land after a newer one; resolves whether the latest write landed. */
let queue: Promise<boolean> = Promise.resolve(true);
/** The file read running for the current draft; a read whose draft was sent or replaced is no longer it. */
let read: symbol | null = null;

/** Save the pins and mark a request ID that also names attachments kept only in memory. */
function savedBody({ text, includeWorkingChanges, target, requestId, attachments, savedMarkdown }: DraftBody): Omit<TarsComposerDraft, "intake"> {
  const pinnedFiles = attachments.filter((part) => part.type === "file_context" && savedMarkdown?.some((ref) => ref.name === part.filePath));
  return { text, includeWorkingChanges, ...(target ? { target } : {}), requestId,
    ...(pinnedFiles.length ? { pinnedFiles, savedMarkdown } : {}),
    ...(requestId !== null && pinnedFiles.length !== attachments.length ? { requestHadAttachments: true as const } : {}) };
}

function snapshot(): TarsComposerDraft {
  const state = useTarsDraftStore.getState();
  const intake = state.intake;
  return { ...savedBody(state), ...(intake ? { intake: { source: intake.source, ...(intake.targetAtImport ? { targetAtImport: intake.targetAtImport } : {}),
    choice: intake.choice, before: savedBody(intake.before) } } : {}) };
}

/** A saved draft as the composer holds it: only its pins come back as files, and a request ID that named other files is dropped. */
function restoredBody(saved: Omit<TarsComposerDraft, "intake">): DraftBody {
  const { requestHadAttachments, pinnedFiles, ...body } = saved;
  return { ...body, attachments: pinnedFiles ?? NO_ATTACHMENTS, requestId: requestHadAttachments ? null : body.requestId };
}

function restoredIntake(saved: TarsDraftIntakeSnapshot | undefined): TarsDraftIntake | null {
  if (!saved) return null;
  return { source: saved.source, targetAtImport: saved.targetAtImport, choice: saved.choice, before: restoredBody(saved.before) };
}

// A failed write belongs to the profile and bridge it started on, even while
// another profile is active. Only the newest write for each profile may retry.
type DraftWrite = { save: () => Promise<unknown>; failed: boolean };
const outstanding = new Map<string, DraftWrite>();

function enqueue(profile: string, entry: DraftWrite): Promise<boolean> {
  outstanding.set(profile, entry);
  entry.failed = false;
  queue = queue.then(entry.save).then(() => {
    if (outstanding.get(profile) === entry) outstanding.delete(profile);
    return true;
  }, () => {
    entry.failed = true;
    console.warn("[tars] the composer draft could not be saved");
    return false;
  });
  return queue;
}

/**
 * Writes the current draft now if it is not saved yet, and resolves whether
 * the latest write landed. Quitting awaits it before the store closes.
 */
export function flushTarsDraft(): Promise<boolean> {
  if (timer) { clearTimeout(timer); timer = null; }
  const profile = owner;
  const save = bridge?.saveDraft;
  const changed = dirty;
  dirty = false;
  if (profile === null || !save) return Promise.resolve(true);
  if (changed) {
    const draft = snapshot();
    // Over the stored limit the draft stays in memory.
    if (draft.text.length <= TARS_DRAFT_MAX_CHARS) {
      const value = isEmptyTarsComposerDraft(draft) ? null : draft;
      return enqueue(profile, { save: () => save({ draft: value }), failed: false });
    }
  }
  const entry = outstanding.get(profile);
  if (entry?.failed) return enqueue(profile, entry);
  return entry ? queue.then(() => !entry.failed) : Promise.resolve(true);
}

/**
 * The quit flush's part: writes the draft and rejects when it could not be
 * saved, so the quit reports a failed save like any other store's and main
 * offers to keep Stave open, retry saving, or quit without saving. Without a
 * draft store there is nothing to save and it resolves.
 */
export async function flushTarsDraftForQuit(): Promise<void> {
  for (const [profile, entry] of outstanding) {
    if (profile !== owner && entry.failed) void enqueue(profile, entry);
  }
  // Never the words: only that a draft was not written.
  const current = flushTarsDraft();
  await queue;
  if (!(await current) || outstanding.size) throw new Error("The Tars draft could not be saved."); // i18n-ignore: diagnostic for the quit flush log
}

function schedule() {
  dirty = true;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { timer = null; void flushTarsDraft(); }, TARS_DRAFT_SAVE_DELAY_MS);
}

function update(patch: Partial<DraftContent>) {
  useTarsDraftStore.setState(patch);
  schedule();
}

/** The draft was sent or replaced: a file read started for it no longer belongs to the one in the composer. */
function dropDraftRead() {
  if (!read) return;
  read = null;
  useTarsDraftStore.setState({ reading: false });
}

/**
 * Starts reading files into the current draft, or returns null while another
 * read for it runs. The read belongs to the draft, not the view: leaving Tars
 * and coming back keeps every composer waiting for it.
 */
export function startTarsDraftRead(): symbol | null {
  if (read) return null;
  read = Symbol("tars-draft-read");
  useTarsDraftStore.setState({ reading: true });
  return read;
}

/**
 * Ends a read and says whether what it read may join the draft: false when
 * the draft it was started for was sent or replaced meanwhile, so a late file
 * never lands in the next message.
 */
export function finishTarsDraftRead(token: symbol): boolean {
  if (read !== token) return false;
  read = null;
  useTarsDraftStore.setState({ reading: false });
  return true;
}

const flushOnHide = () => { if (document.visibilityState === "hidden") void flushTarsDraft(); };
const flushOnLeave = () => { void flushTarsDraft(); };

/**
 * Reads the saved draft once per bridge. Words typed before it arrives win over
 * the saved copy, so a slow read can never erase them. A saved request ID that
 * carried an unsaved file is dropped. A draft restored with its complete set
 * of pins can retry the same request. An imported Task message comes back
 * with its source and the user's answer about the target, if any.
 *
 * `profileId` names whose draft `next` reads and writes. When it differs from
 * the draft in memory, that one is first saved through its own bridge and set
 * aside, so one profile's words never show or get sent in another.
 */
export function hydrateTarsDraft(next: DraftBridge | undefined, profileId: string = TARS_DEFAULT_PROFILE_ID): Promise<void> {
  if (owner !== null && owner !== profileId) {
    void flushTarsDraft();
    const { text, includeWorkingChanges, target, requestId, attachments, savedMarkdown, intake } = useTarsDraftStore.getState();
    parked.set(owner, { text, includeWorkingChanges, target, requestId, attachments, savedMarkdown, intake });
    dropDraftRead();
    useTarsDraftStore.setState({ ...(parked.get(profileId) ?? EMPTY), ready: false });
    parked.delete(profileId);
    hydrating = null;
  }
  owner = profileId;
  if (bridge === next && hydrating) return hydrating;
  bridge = next;
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    window.removeEventListener("pagehide", flushOnLeave);
    document.removeEventListener("visibilitychange", flushOnHide);
    window.addEventListener("pagehide", flushOnLeave);
    document.addEventListener("visibilitychange", flushOnHide);
  }
  // A parked clear is intentional. A read racing its save could resurrect old text.
  const read = outstanding.has(profileId) ? undefined : next?.getDraft;
  if (!read) {
    useTarsDraftStore.setState({ ready: true });
    hydrating = Promise.resolve();
    return hydrating;
  }
  // The same bridge may be selected again while an earlier read is still pending.
  const pending = read().then((saved) => {
    if (hydrating !== pending) return;
    const current = useTarsDraftStore.getState();
    if (saved && isEmptyTarsComposerDraft(current) && !current.attachments.length && current.requestId === null && !current.intake) {
      const { intake, ...body } = saved;
      dropDraftRead();
      useTarsDraftStore.setState({ ...restoredBody(body), intake: restoredIntake(intake), ready: true });
    } else useTarsDraftStore.setState({ ready: true });
  }).catch(() => {
    // Unreadable storage: the composer still works, with a draft that lasts for this window.
    if (hydrating === pending) useTarsDraftStore.setState({ ready: true });
  });
  hydrating = pending;
  return pending;
}

/** Restoring history must never combine two instructions or carry another work's files. */
export function restoreFailedTarsMessage(message: { text: string; target?: TarsWorkTarget; includeWorkingChanges?: boolean }): boolean {
  const current = useTarsDraftStore.getState();
  const sameTarget = current.target?.responsibilityId === message.target?.responsibilityId;
  if (!current.ready || current.reading || current.intake || current.requestId || current.attachments.length ||
      current.savedMarkdown?.length || (current.target && !sameTarget)) return false;
  const includeWorkingChanges = Boolean(message.includeWorkingChanges);
  if (current.text || current.includeWorkingChanges) {
    return sameTarget && current.text === message.text && current.includeWorkingChanges === includeWorkingChanges;
  }
  update({ text: message.text, target: message.target, includeWorkingChanges });
  return true;
}

/** An edit is a new message: it drops the request ID a failed send left, so the next send cannot be mistaken for a retry. */
export function setTarsDraftText(text: string) {
  const current = useTarsDraftStore.getState();
  if (current.text === text) return;
  update({ text, requestId: null });
}

export function setTarsDraftTarget(target: TarsWorkTarget | undefined) {
  if (useTarsDraftStore.getState().target?.responsibilityId === target?.responsibilityId) return;
  update({ target, requestId: null });
}

/**
 * Puts back the draft from before an import, in one step and with its request
 * ID: setting the words, files and choices one by one would each drop the ID,
 * so a cancelled import would turn an unchanged retry into a new request.
 */
export function restoreTarsDraftBefore(before: TarsDraftBefore) {
  update({ ...before, intake: null });
}

/** Records or clears the import. Not an edit of the message, so a pending request ID stays. */
export function setTarsDraftIntake(intake: TarsDraftIntake | null) {
  if (useTarsDraftStore.getState().intake === intake) return;
  update({ intake });
}

export function setTarsDraftWorkingChanges(includeWorkingChanges: boolean) {
  const current = useTarsDraftStore.getState();
  if (current.includeWorkingChanges === includeWorkingChanges) return;
  update({ includeWorkingChanges, requestId: null });
}

/**
 * Replaces the attached files. Like an edit to the words, it drops the request
 * ID a send that did not come back left: the host names each request ID's
 * exact message, so files added or removed make a new message, not a retry.
 */
export function setTarsDraftAttachments(attachments: readonly AttachmentContext[], savedMarkdown = useTarsDraftStore.getState().savedMarkdown) {
  const current = useTarsDraftStore.getState();
  if (current.attachments === attachments || (!current.attachments.length && !attachments.length)) return;
  const kept = savedMarkdown?.filter((ref) => attachments.some((part) => part.type === "file_context" && part.filePath === ref.name));
  update({ attachments: attachments.length ? attachments : NO_ATTACHMENTS, savedMarkdown: kept?.length ? kept : undefined, requestId: null });
}

/** Adds text after what is there, separated by a blank line; nothing is replaced. */
export function appendTarsDraft(addition: string) {
  const { text } = useTarsDraftStore.getState();
  setTarsDraftText(text.trim() ? `${text.trimEnd()}\n\n${addition}` : addition);
}

/**
 * Starts a send of the current draft: reuses the request ID an unchanged
 * retry carries, otherwise mints one, and saves it with the draft before the
 * message goes out, so the host can drop this draft in the same write that
 * saves the message. The send must carry the returned choice and files: they
 * are what this request ID names.
 *
 * Null when a draft store exists but that save failed: the send stops there,
 * with the words kept, and the composer shows it as a failed send. Sending
 * anyway could leave a message the saved draft does not know about, so the
 * draft would come back after a restart and be sent a second time.
 */
export async function beginTarsDraftSend(): Promise<{ requestId: string; text: string; includeWorkingChanges: boolean; attachments: readonly AttachmentContext[]; savedMarkdown?: TarsComposerDraft["savedMarkdown"]; target?: TarsWorkTarget } | null> {
  const { requestId: retried, text, includeWorkingChanges, attachments, target, savedMarkdown } = useTarsDraftStore.getState();
  const requestId = retried ?? crypto.randomUUID();
  useTarsDraftStore.setState({ requestId });
  dirty = true;
  // No message carries this request ID yet, so keeping it for the next try is still the same, unsent request.
  if (!(await flushTarsDraft())) return null;
  // The words as they stand in the draft, not as sent (the composer trims what it sends), so settling compares like with like.
  return { requestId, text, includeWorkingChanges, attachments, ...(target ? { target, savedMarkdown } : {}) };
}

/**
 * Settles a send with what `beginTarsDraftSend` returned. `sent`: the message
 * exists, so the draft that sent it is cleared. `failed`: the message exists
 * but failed, so the words stay for a new message. `unsent`: nothing is known
 * to exist; the draft and its request ID stay, so an unchanged retry cannot
 * send twice. Only the draft this send carried is touched: one edited since
 * (an edit drops the request ID) or sent again under another ID is newer, and
 * a late settle from an earlier send must not clear or detach it.
 */
export function settleTarsDraftSend(args: { requestId: string; text: string; outcome: "sent" | "failed" | "unsent" }) {
  if (args.outcome === "unsent") return;
  const current = useTarsDraftStore.getState();
  if (current.requestId !== args.requestId) {
    // The user changed profiles in flight. Admission already removed the matching
    // persisted draft. Never write the old result through the active bridge.
    for (const [profileId, saved] of parked) {
      if (saved.requestId !== args.requestId || saved.text !== args.text) continue;
      if (args.outcome === "sent") parked.delete(profileId);
      else parked.set(profileId, { ...saved, requestId: null });
      break;
    }
    return;
  }
  if (args.outcome === "sent" && current.text === args.text) {
    dropDraftRead();
    update({ ...EMPTY });
  } else update({ requestId: null });
  void flushTarsDraft();
}

/** Test seam: forget the bridge and the in-memory draft. */
export function resetTarsDraftForTests() {
  if (timer) clearTimeout(timer);
  timer = null;
  dirty = false;
  bridge = undefined;
  owner = null;
  parked.clear();
  outstanding.clear();
  hydrating = null;
  queue = Promise.resolve(true);
  read = null;
  useTarsDraftStore.setState({ ...EMPTY, ready: false, reading: false });
}
