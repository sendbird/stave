import { captureLensPreview } from "./browser-capture-preview";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { LensActionEffects, LensDialogEffect } from "./browser-action-effects";
import { bindLensAutomation, runLensAutomation } from "./browser-automation-control";
import { resolvePreferredBrowserSession } from "./browser-manager";

const PAGE_ACTIONS = new Set([
  "stave_lens_open_session", "stave_lens_navigate", "stave_lens_reload",
  "stave_lens_click", "stave_lens_type", "stave_lens_evaluate",
  "stave_lens_set_style", "stave_lens_fill_saved_account", "stave_lens_download",
  "stave_lens_set_viewport", "stave_lens_set_appearance", "stave_lens_screenshot",
  "stave_lens_call_site_tool",
]);

const CAPTURE_TOOLS = new Set(["stave_lens_navigate", "stave_lens_reload", "stave_lens_click", "stave_lens_type", "stave_lens_evaluate", "stave_lens_call_site_tool", "stave_lens_set_style", "stave_lens_screenshot"]);

function reportLensDialog(result: CallToolResult, dialog: LensDialogEffect): CallToolResult {
  const previous = result.structuredContent;
  if (result.isError || !previous) return result;
  const effects = previous.effects as LensActionEffects | undefined;
  if (effects?.dialog) return result;

  const structuredContent = { ...previous, effects: { domChanged: false, ...effects, dialog } };
  const originalJson = JSON.stringify(previous);
  const originalPrettyJson = JSON.stringify(previous, null, 2);
  const content = result.content.map((block) =>
    block.type === "text" && (block.text === originalJson || block.text === originalPrettyJson)
      ? { ...block, text: JSON.stringify(structuredContent, null, 2) }
      : block,
  );
  return { ...result, structuredContent, content };
}

/** Apply one takeover boundary to every registered browser tool. */
export function controlledLensTools(server: McpServer): McpServer {
  return new Proxy(server, {
    get(target, property, receiver) {
      if (property !== "registerTool") return Reflect.get(target, property, receiver);
      return (name: string, config: unknown, handler: (...args: unknown[]) => Promise<CallToolResult>) => {
        const wrapped = (...args: unknown[]) => {
          const input = args[0] as { workspaceId?: string; lensSessionId?: string } | undefined;
          let session = input?.workspaceId ? resolvePreferredBrowserSession(input.workspaceId, input.lensSessionId) : undefined;
          return runLensAutomation(name, async () => {
            if (session) bindLensAutomation(session);
            const result = await handler(...args);
            session ??= input?.workspaceId ? resolvePreferredBrowserSession(input.workspaceId, input.lensSessionId) : undefined;
            return result;
          }, async () => {
            if (!CAPTURE_TOOLS.has(name)) return;
            if (!session || session.webContents.isDestroyed()) return;
            return captureLensPreview(session);
          }, {
            actsOnPage: PAGE_ACTIONS.has(name),
            reportDialog: reportLensDialog,
            reportDenied: (response, downloads): CallToolResult => ({
              ...response,
              structuredContent: { ...response.structuredContent, downloads },
              content: [
                ...response.content,
                { type: "text" as const, text: JSON.stringify({ downloads }) },
              ],
            }),
          });
        };
        return Reflect.apply(target.registerTool, target, [name, config, wrapped]);
      };
    },
  });
}
