import type { ReactNode } from "react";
import {
  AppWindow,
  Blocks,
  Bot,
  ChartColumn,
  FileCode,
  FileText,
  FolderOpen,
  Globe,
  ListChecks,
  Pencil,
  Search,
  Terminal,
  Wrench,
} from "lucide-react";
import { controlIconSizes } from "@/components/aui/recipes/control-metrics";
import { getToolLeafName, isStaveToolName } from "@/lib/tool-display-name";
import { normalizeTraceToolName } from "./assistant-trace.utils";

/**
 * The object glyph's box. `controlIconSizes.md` is what AUI `ToolRun` sizes its
 * own glyph slot to, and passing it explicitly is what keeps a lucide icon from
 * falling back to its 24px default inside the row.
 */
export const TRACE_GLYPH_SIZE = controlIconSizes.md;

// Only classify actions in the managed namespace. Other MCP servers can
// publish identical leaf names and keep the ordinary external-tool glyph.
function managedToolIcon(name: string) {
  const action = getToolLeafName(name);
  if (action.startsWith("stave_lens_")) return AppWindow;
  if (action === "stave_show_view") return ChartColumn;
  if (action === "stave_render_html" || action === "stave_preview_html") return FileCode;
  if (action === "stave_write_plan_file" || action.includes("_todo")) return ListChecks;
  if (action.includes("_workspace")) return FolderOpen;
  if (action.includes("_agent") || action.includes("_delegate")) return Bot;
  return Blocks;
}

/**
 * The one glyph per tool: command, file, edit, search, web, Stave's own tools,
 * and a wrench for any other tool. Every surface that draws a tool by its
 * name (the trace's tool rows, Bridge's agent cards) reads it from here.
 */
export function getToolIcon(toolName: string): ReactNode {
  if (isStaveToolName(toolName)) {
    const Icon = managedToolIcon(toolName);
    return <Icon size={TRACE_GLYPH_SIZE} />;
  }

  switch (normalizeTraceToolName(toolName)) {
    case "bash":
      return <Terminal size={TRACE_GLYPH_SIZE} />;
    case "read":
    case "write":
      return <FileText size={TRACE_GLYPH_SIZE} />;
    case "edit":
      return <Pencil size={TRACE_GLYPH_SIZE} />;
    case "glob":
    case "grep":
    /* ACP `search` kind — the canonical name ACP providers map onto. */
    case "search":
      return <Search size={TRACE_GLYPH_SIZE} />;
    case "websearch":
    case "webfetch":
      return <Globe size={TRACE_GLYPH_SIZE} />;
    default:
      return <Wrench size={TRACE_GLYPH_SIZE} />;
  }
}
