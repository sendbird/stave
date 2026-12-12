type Request = <T>(method: string, params: unknown) => Promise<T>;

/** App Server answers a method it does not have by listing the ones it does. */
function isUnsupportedCodexMethod(error: unknown, method: string) {
  const message = error instanceof Error ? error.message : String(error);
  return (
    message.includes(`unknown variant \`${method}\``) ||
    (/method not found/i.test(message) && message.includes(method))
  );
}

/**
 * Removes the last `numTurns` turns of a thread. Current App Server has no
 * `thread/rollback`; `thread/revert` removes a turn and every later one
 * (verified against codex-cli 0.177.3: `{ threadId, beforeTurnId }`, with
 * `thread/turns/list` listing turns newest first). A runtime without those
 * methods still gets `thread/rollback`.
 */
export async function revertCodexThreadTurns(args: {
  request: Request;
  threadId: string;
  numTurns: number;
}): Promise<void> {
  let turnId: unknown;
  try {
    const page = await args.request<{ data?: Array<{ id?: unknown }> }>("thread/turns/list", {
      threadId: args.threadId,
      limit: args.numTurns,
    });
    turnId = page?.data?.[args.numTurns - 1]?.id;
  } catch (error) {
    if (!isUnsupportedCodexMethod(error, "thread/turns/list")) throw error;
    await args.request("thread/rollback", { threadId: args.threadId, numTurns: args.numTurns });
    return;
  }
  if (typeof turnId !== "string" || !turnId) {
    throw new Error(`The Codex thread has fewer than ${args.numTurns} turn(s) to roll back.`);
  }
  try {
    await args.request("thread/revert", { threadId: args.threadId, beforeTurnId: turnId });
  } catch (error) {
    if (!isUnsupportedCodexMethod(error, "thread/revert")) throw error;
    await args.request("thread/rollback", { threadId: args.threadId, numTurns: args.numTurns });
  }
}

/**
 * Removes one turn that just ended (a refused turn about to rerun) and every
 * turn after it, so the rerun does not send its prompt twice. A runtime
 * without `thread/revert` rolls back one turn only after `thread/read` shows
 * that turn is the thread's last. False when neither can be done safely.
 */
export async function dropCodexTurn(args: {
  request: Request;
  threadId: string;
  turnId: string;
}): Promise<boolean> {
  if (!args.turnId) return false;
  try {
    await args.request("thread/revert", { threadId: args.threadId, beforeTurnId: args.turnId });
    return true;
  } catch (error) {
    if (!isUnsupportedCodexMethod(error, "thread/revert")) return false;
  }
  try {
    const response = await args.request<{ thread?: { turns?: unknown } }>("thread/read", {
      threadId: args.threadId,
      includeTurns: true,
    });
    const turns = response?.thread?.turns;
    if (!Array.isArray(turns)) return false;
    const last: unknown = turns[turns.length - 1];
    if (typeof last !== "object" || last === null || (last as { id?: unknown }).id !== args.turnId) {
      return false;
    }
    await args.request("thread/rollback", { threadId: args.threadId, numTurns: 1 });
    return true;
  } catch {
    return false;
  }
}
