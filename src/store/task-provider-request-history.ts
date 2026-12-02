import { loadTaskMessagesPage } from "@/lib/db/workspaces.db";
import { getProviderSessionCursor } from "@/lib/providers/provider-sessions";
import type { ProviderId } from "@/lib/providers/provider.types";
import { loadResumeHistory } from "@/lib/providers/resume-history";
import { isTaskManaged } from "@/lib/tasks";
import type { WorkspaceSessionState } from "@/store/workspace-session-state";
import type { ChatMessage } from "@/types/chat";

/** Read before taking one-shot context, while a refused send can still restore its draft. */
export function loadTaskProviderRequestHistory(args: {
  workspaceId: string;
  taskId: string;
  fallbackHistory: ChatMessage[];
  readSession: () => WorkspaceSessionState | null;
  providerId: ProviderId;
  accountProfileId?: string;
  filterMessages: (messages: ChatMessage[]) => ChatMessage[];
}) {
  const { taskId } = args;
  const readSnapshot = () => {
    const session = args.readSession();
    const task = session?.tasks.find((entry) => entry.id === taskId);
    if (!session || !task || task.archivedAt || isTaskManaged(task) || session.activeTurnIdsByTask[taskId]) return null;
    const messages = session.messagesByTask[taskId];
    return {
      session, messages,
      window: messages ? args.filterMessages(messages) : args.fallbackHistory,
      cursor: getProviderSessionCursor({
        sessions: session.providerSessionByTask[taskId],
        providerId: args.providerId, accountProfileId: args.accountProfileId,
      }),
    };
  };
  const before = readSnapshot();
  if (!before) return null;

  const pending = loadResumeHistory({
    history: before.window,
    messageCount: before.session.messageCountByTask[taskId],
    session: before.cursor,
    filterMessages: args.filterMessages,
    readPage: (query) => loadTaskMessagesPage({ ...query, workspaceId: args.workspaceId, taskId }),
  });
  if (!pending) return { ...before, requestHistory: { history: before.window } };
  return pending.then((history) => {
    const after = readSnapshot();
    if (!after) return null;
    const unchanged = after.messages === before.messages &&
      after.cursor?.nativeSessionId === before.cursor?.nativeSessionId &&
      after.cursor?.syncedThroughMessageId === before.cursor?.syncedThroughMessageId;
    return { ...after, requestHistory: unchanged ? history : { history: after.window } };
  });
}
