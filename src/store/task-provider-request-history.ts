import { loadTaskMessagesPage, type ProviderSessionCursor } from "@/lib/db/workspaces.db";
import { loadResumeHistory } from "@/lib/providers/resume-history";
import type { ChatMessage } from "@/types/chat";

export function loadTaskProviderRequestHistory(args: {
  workspaceId: string;
  taskId: string;
  history: ChatMessage[];
  messageCount?: number;
  session?: ProviderSessionCursor | null;
  filterMessages: (messages: ChatMessage[]) => ChatMessage[];
}) {
  return loadResumeHistory({
    history: args.history,
    messageCount: args.messageCount,
    session: args.session,
    readPage: async (query) => {
      const page = await loadTaskMessagesPage({ ...query, workspaceId: args.workspaceId, taskId: args.taskId });
      return { ...page, messages: args.filterMessages(page.messages) };
    },
  });
}
