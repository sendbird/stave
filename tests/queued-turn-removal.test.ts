import { afterEach, describe, expect, test } from "bun:test";
import {
  applyQueuedTurnEdit,
  canSaveQueuedTurnEdit,
  offerQueuedTurnRemovalUndo,
  removeQueuedTurns,
  restoreRemovedQueuedTurns,
} from "@/components/session/composer-shelf/queued-turn-removal";
import {
  clearPendingUndos,
  runPendingUndo,
  withdrawPendingUndo,
} from "@/lib/notifications/pending-undo";
import type { PromptDraftQueuedTurn } from "@/types/chat";

afterEach(() => clearPendingUndos());

const queued = (
  id: string,
  patch: Partial<PromptDraftQueuedTurn> = {},
): PromptDraftQueuedTurn => ({
  id,
  queuedAt: "2026-12-09T00:00:00.000Z",
  content: `Queued ${id}`,
  attachedFilePaths: [],
  attachments: [],
  ...patch,
});

const ids = (items: readonly PromptDraftQueuedTurn[]) => items.map((item) => item.id);

describe("① an edit that empties a queued message is refused", () => {
  test("empty or blank text without attachments cannot be saved", () => {
    const item = queued("a");
    expect(canSaveQueuedTurnEdit(item, "")).toBe(false);
    expect(canSaveQueuedTurnEdit(item, "  \n ")).toBe(false);
    expect(applyQueuedTurnEdit([item], { itemId: "a", content: "" })).toBeNull();
  });

  test("a message that still carries attachments may lose its text", () => {
    const item = queued("a", { attachedFilePaths: ["README.md"] });
    expect(applyQueuedTurnEdit([item], { itemId: "a", content: "" })).toEqual([
      { ...item, content: "", questionReply: undefined },
    ]);
  });

  test("a real edit keeps the item and its place, and drops a stale reply", () => {
    const items = [
      queued("a"),
      queued("b", { questionReply: { kind: "answers", answers: {} } as never }),
      queued("c"),
    ];
    const next = applyQueuedTurnEdit(items, { itemId: "b", content: "Changed" });
    expect(ids(next ?? [])).toEqual(["a", "b", "c"]);
    expect(next?.[1]?.content).toBe("Changed");
    expect(next?.[1]?.questionReply).toBeUndefined();
  });

  test("an item that left the queue meanwhile is not written back", () => {
    expect(applyQueuedTurnEdit([queued("a")], { itemId: "gone", content: "x" })).toBeNull();
  });
});

describe("② Undo restores removed messages into the current queue", () => {
  test("clear all, queue a new message, undo: both remain, originals in their order", () => {
    const original = [
      queued("a", { providerId: "codex", model: "gpt-5.5" }),
      queued("b", {
        attachedFilePaths: ["src/app.ts"],
        attachments: [{ kind: "image", id: "img", dataUrl: "data:image/png;base64,AA", label: "shot.png" }],
      }),
      queued("c", { autoRouting: true }),
    ];
    let queue: PromptDraftQueuedTurn[] = original;
    const { next, removed } = removeQueuedTurns({ queuedTurns: queue, itemIds: "all" });
    queue = next;
    expect(queue).toEqual([]);

    offerQueuedTurnRemovalUndo({ removed, read: () => queue, write: (restored) => { queue = restored; } });
    queue = [...queue, queued("new")];

    expect(runPendingUndo()).toBe(true);
    expect(ids(queue)).toEqual(["a", "b", "c", "new"]);
    // Same objects back: text, attachments and send target untouched.
    expect(queue.slice(0, 3)).toEqual(original);
  });

  test("a single delete returns to its slot after the item that preceded it", () => {
    const { next, removed } = removeQueuedTurns({
      queuedTurns: [queued("a"), queued("b"), queued("c")],
      itemIds: ["b"],
    });
    expect(ids(next)).toEqual(["a", "c"]);
    expect(ids(restoreRemovedQueuedTurns([...next, queued("d")], removed))).toEqual([
      "a",
      "b",
      "c",
      "d",
    ]);
  });

  test("an id that is queued again is not duplicated", () => {
    const { removed } = removeQueuedTurns({ queuedTurns: [queued("a")], itemIds: ["a"] });
    expect(ids(restoreRemovedQueuedTurns([queued("a")], removed))).toEqual(["a"]);
  });
});

describe("③ Undo never brings back a message that was sent or steered", () => {
  test("a message a steer has taken leaves the queue and is not offered back", () => {
    const claimed = new Set(["a"]);
    const { next, removed } = removeQueuedTurns({
      queuedTurns: [queued("a"), queued("b")],
      itemIds: "all",
      isClaimed: (id) => claimed.has(id),
    });
    expect(next).toEqual([]);
    expect(ids(removed.map((entry) => entry.item))).toEqual(["b"]);

    let queue: PromptDraftQueuedTurn[] = next;
    offerQueuedTurnRemovalUndo({ removed, read: () => queue, write: (restored) => { queue = restored; } });
    runPendingUndo();
    const sends = queue.filter((item) => item.id === "a").length;
    expect(sends).toBe(0);
    expect(ids(queue)).toEqual(["b"]);
  });

  test("a message dispatched after another was deleted stays sent; the deleted one moves up", () => {
    let queue = [queued("a"), queued("b"), queued("c")];
    const { next, removed } = removeQueuedTurns({ queuedTurns: queue, itemIds: ["b"] });
    queue = next;
    offerQueuedTurnRemovalUndo({ removed, read: () => queue, write: (restored) => { queue = restored; } });
    // The next turn starts and sends "a": every send removes its item from the queue.
    queue = queue.filter((item) => item.id !== "a");

    runPendingUndo();
    expect(ids(queue)).toEqual(["b", "c"]);
  });

  test("Undo asks again and skips a message a send took after the removal", () => {
    let queue = [queued("a"), queued("b")];
    const taken = new Set<string>();
    const { next, removed } = removeQueuedTurns({
      queuedTurns: queue,
      itemIds: "all",
      isClaimed: (id) => taken.has(id),
    });
    queue = next;
    expect(ids(removed.map((entry) => entry.item))).toEqual(["a", "b"]);
    offerQueuedTurnRemovalUndo({
      removed,
      read: () => queue,
      write: (restored) => { queue = restored; },
      isClaimed: (id) => taken.has(id),
    });
    // A send that read "a" before it was removed delivers it meanwhile.
    taken.add("a");

    expect(runPendingUndo()).toBe(true);
    expect(ids(queue)).toEqual(["b"]);
  });

  test("nothing removable means no toast", () => {
    expect(
      offerQueuedTurnRemovalUndo({ removed: [], read: () => [], write: () => {} }),
    ).toBeNull();
  });
});

describe("④ after the Undo window, deleted messages stay deleted", () => {
  test("a closed toast cannot restore, and the queue never holds the deleted message", () => {
    let queue = [queued("a"), queued("b")];
    const { next, removed } = removeQueuedTurns({ queuedTurns: queue, itemIds: ["a"] });
    queue = next;
    const toastId = offerQueuedTurnRemovalUndo({
      removed,
      read: () => queue,
      write: (restored) => {
        queue = restored;
      },
    });
    expect(toastId).not.toBeNull();
    // The toast timing out withdraws its offer.
    withdrawPendingUndo(toastId!);

    expect(runPendingUndo()).toBe(false);
    expect(ids(queue)).toEqual(["b"]);
  });
});
