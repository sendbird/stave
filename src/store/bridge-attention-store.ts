/**
 * Bridge's attention projection, computed once for the whole app.
 *
 * The top bar, the sidebar Work queue and Bridge View used to run the same
 * projection hook three times, each subscribing to streamed task state and
 * reading result reviews on its own. One producer
 * (`BridgeAttentionProducer`, mounted in the shell) now publishes the result
 * here, and every entry point reads the same snapshot with its own selector,
 * so they can never disagree about what waits on the user.
 */
import { create } from "zustand";
import type {
  BridgeAttentionItem,
  BridgeAttentionProjection,
} from "@/lib/bridge/attention-projection";
import type { BridgeQueueStatus } from "@/lib/bridge/bridge-queue-status";
import { shareBridgeAttentionSnapshot } from "@/lib/bridge/attention-sharing";
import { EMPTY_BRIDGE_INBOX, type BridgeInbox } from "@/lib/bridge/inbox-model";

export interface BridgeAttentionSnapshot extends BridgeAttentionProjection {
  /** Active persisted ids, including episodes whose run is no longer cached. */
  snoozedAttentionIds: readonly string[];
  snoozedCount: number;
  needsYouTaskCount: number;
  /** The items with the notifications that speak for them, for Bridge and the bell. */
  inbox: BridgeInbox;
  /** What the Bridge header may claim; never "clear" before every source answered. */
  queueStatus: BridgeQueueStatus;
  resultReviewError: string;
  resultReviewTracked: boolean;
  resultReviewLoaded: boolean;
  resultReviewTotal: number;
  resultReviewHasMore: boolean;
  snoozeError: string;
  refreshResultReviews: () => void;
  refreshSnoozes: () => void;
}

const EMPTY_ITEMS: BridgeAttentionItem[] = [];
const noop = () => {};

/** Before the producer publishes, nothing has been read: "checking", not "clear". */
export const EMPTY_BRIDGE_ATTENTION: BridgeAttentionSnapshot = {
  snoozedAttentionIds: [],
  snoozedCount: 0,
  needsYouTaskCount: 0,
  items: EMPTY_ITEMS,
  count: 0,
  blockingItems: EMPTY_ITEMS,
  reviewItems: EMPTY_ITEMS,
  snoozedItems: EMPTY_ITEMS,
  highestAttentionByWorkspaceId: {},
  attentionItemsByWorkspaceId: {},
  inbox: EMPTY_BRIDGE_INBOX,
  queueStatus: "checking",
  resultReviewError: "",
  resultReviewTracked: false,
  resultReviewLoaded: false,
  resultReviewTotal: 0,
  resultReviewHasMore: false,
  snoozeError: "",
  refreshResultReviews: noop,
  refreshSnoozes: noop,
};

export const useBridgeAttentionStore = create<{
  snapshot: BridgeAttentionSnapshot;
}>(() => ({ snapshot: EMPTY_BRIDGE_ATTENTION }));

/**
 * Publishes a pass of the producer. Slices equal to the published ones keep
 * their references, so a streamed chunk that changes nothing a reader shows
 * publishes nothing, and a change re-renders only the readers of its slice.
 */
export function publishBridgeAttention(snapshot: BridgeAttentionSnapshot) {
  const previous = useBridgeAttentionStore.getState().snapshot;
  const shared = shareBridgeAttentionSnapshot(previous, snapshot);
  if (shared !== previous) {
    useBridgeAttentionStore.setState({ snapshot: shared });
  }
}

/**
 * Reads one slice of the shared snapshot. Selectors must return a value the
 * snapshot already holds (or a primitive), never a fresh container.
 */
export function useBridgeAttention<T>(
  selector: (snapshot: BridgeAttentionSnapshot) => T,
): T {
  return useBridgeAttentionStore((state) => selector(state.snapshot));
}
