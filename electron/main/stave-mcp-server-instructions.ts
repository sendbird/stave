/**
 * Server-level `instructions` for the Stave local MCP server.
 *
 * Hosts surface this string once per session next to the server name, and it
 * stays visible even when the host defers the tool schemas themselves (tool
 * search / lazy loading). It therefore has to do two jobs in very little
 * space: name the tool families so the model can find the right one without
 * probing, repeat the two rules that most often waste a round trip, and say
 * when to show an inline HTML page: with deferred schemas, this line is the
 * only place a model learns that it may reach for one unasked.
 *
 * Keep it short. Every line is resident in every turn of every provider
 * session that connects to the server.
 */
export function buildStaveLocalMcpServerInstructions(options?: {
  browserToolsEnabled?: boolean;
}) {
  const lines = [
    "Tools for the Stave desktop app that is running this session.",
    "stave_*_workspace_* manages Information (notes, todos, fields and links). stave_remember/stave_forget/stave_list_repository_memories manage project memory. stave_create_workspace and stave_restore_workspace manage checkouts. Find tasks with stave_search_tasks or stave_list_tasks. Use stave_run_task or stave_stop_task to drive tasks.",
    "Find saved agents with stave_list_agents and run status with stave_list_agent_runs. stave_delegate_task and stave_*_delegated_task* drive subagents. stave_*_automation* and stave_*_wake_up* manage Schedules. New task schedules start paused. stave_respond_user_input answers questions. Only the user answers approvals in Stave.",
    "Show, without being asked, what reads better than text. Data (a table, chart, KPI or timeline): stave_show_view. A flow, architecture, UI layout, mockup or interactive page: stave_render_html, checked first with stave_preview_html. Keep short answers, code and plain lists as text.",
    "[Retrieved Context] and [Stave Workspace Context] are current; use stave_get_workspace_information only for information you still need.",
  ];
  if (options?.browserToolsEnabled !== false) {
    lines.push(
      "stave_lens_* drive the workspace's embedded browser; prefer stave_lens_snapshot, scoped stave_lens_get_text, or a screenshot before raw HTML, console, or network dumps, and address elements by snapshot ref.",
    );
  }
  return lines.join("\n");
}
