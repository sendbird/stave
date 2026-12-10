import type { IDockviewPanelProps } from "dockview-react";
import { McpAppView } from "@/components/session/message/mcp-app-view";
import { parsePanePanelId } from "@/lib/panes/types";
import { useAppStore } from "@/store/app.store";

export function McpAppSurfacePanel({ api }: IDockviewPanelProps) {
  const surface = parsePanePanelId(api.id);
  const tab = useAppStore((state) => surface?.kind === "mcp-app"
    ? state.mcpAppTabs.find((item) => item.reference.viewId === surface.viewId)
    : undefined);
  return tab ? <McpAppView {...tab} inPane /> : null;
}
