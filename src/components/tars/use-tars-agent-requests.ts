import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "@/i18n";
import { collectTarsAgentRequests, type TarsAgentRequestItem, type TarsAgentRequestResponse } from "@/lib/tars/agent-requests";
import type { TarsDecisionView } from "@/lib/tars/decisions";
import type { TarsBridgeApi, TarsResponsibility } from "@/lib/tars/types";
import { answerTarsOwnedRequest } from "@/store/tars-owned-control";

/** Where one request's answer stands: being sent, or not delivered (with the answer to send again). */
export interface TarsAgentRequestState {
  sending: boolean;
  /** A translated reason; the item stays with it and a retry. */
  error: string | null;
  /** The answer that was not delivered, sent again by Retry. */
  last: TarsAgentRequestResponse | null;
}

const IDLE: TarsAgentRequestState = { sending: false, error: null, last: null };

export interface TarsAgentRequests {
  /** What waits now, oldest first. */
  items: readonly TarsAgentRequestItem[];
  stateOf: (id: string) => TarsAgentRequestState;
  /** Sends one answer; resolves whether it was delivered. */
  respond: (item: TarsAgentRequestItem, response: TarsAgentRequestResponse, source: "click" | "key") => Promise<boolean>;
  /** An answer is on its way. */
  busy: boolean;
}

/**
 * The agents' approvals and questions in the dock, and their answers. The
 * list is the snapshot's: an item leaves when its request leaves the work
 * (delivered here, answered elsewhere, or stale), never because this view
 * guessed. A request the host said no longer waits is hidden at once, until
 * the snapshot catches up.
 */
export function useTarsAgentRequests({ responsibilities, decisions, bridge, onSettled }: {
  responsibilities: readonly TarsResponsibility[] | null | undefined;
  decisions: readonly Pick<TarsDecisionView, "state" | "options">[];
  /** Absent: the app's Tars bridge. */
  bridge?: TarsBridgeApi;
  /** After an answer reached the host (delivered, refused or already answered): the conversation reads its record. */
  onSettled?: () => void;
}): TarsAgentRequests {
  const { t } = useTranslation(["shell"]);
  const [states, setStates] = useState<ReadonlyMap<string, TarsAgentRequestState>>(new Map());
  const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
  const sending = useRef(new Set<string>());
  const settled = useRef(onSettled);
  useEffect(() => { settled.current = onSettled; }, [onSettled]);
  const waiting = useMemo(() => collectTarsAgentRequests(responsibilities ?? [], decisions), [decisions, responsibilities]);
  const items = useMemo(() => gone.size ? waiting.filter((item) => !gone.has(item.ref)) : waiting, [gone, waiting]);
  // What no longer waits takes its error and its "closed" mark with it, so the same request coming back is shown again.
  useEffect(() => {
    const ids = new Set(waiting.map((item) => item.id));
    const refs = new Set(waiting.map((item) => item.ref));
    setStates((current) => [...current.keys()].every((id) => ids.has(id)) ? current : new Map([...current].filter(([id]) => ids.has(id))));
    setGone((current) => [...current].every((ref) => refs.has(ref)) ? current : new Set([...current].filter((ref) => refs.has(ref))));
  }, [gone, waiting]);
  const set = useCallback((id: string, state: TarsAgentRequestState | null) => setStates((current) => {
    const next = new Map(current);
    if (state) next.set(id, state); else next.delete(id);
    return next;
  }), []);
  const respond = useCallback<TarsAgentRequests["respond"]>(async (item, response, source) => {
    if (sending.current.has(item.id)) return false;
    sending.current.add(item.id);
    set(item.id, { sending: true, error: null, last: response });
    try {
      const outcome = await answerTarsOwnedRequest({ item, response, source, bridge });
      if (outcome.kind === "delivered" || outcome.kind === "gone") {
        set(item.id, null);
        // The published snapshot usually already dropped it; this covers a host that has not observed the task again yet.
        setGone((current) => new Set(current).add(item.ref));
      } else {
        set(item.id, { sending: false, error: t(outcome.kind === "failed" ? "shell:tars.tray.requestUncertain" : outcome.reasonKey), last: response });
      }
      if (outcome.kind !== "failed") settled.current?.();
      return outcome.kind === "delivered";
    } finally {
      sending.current.delete(item.id);
    }
  }, [bridge, set, t]);
  const stateOf = useCallback((id: string) => states.get(id) ?? IDLE, [states]);
  const busy = useMemo(() => [...states.values()].some((state) => state.sending), [states]);
  return { items, stateOf, respond, busy };
}
