import * as stylex from "@stylexjs/stylex";
import { StructuredViewBlock } from "@/components/ai-elements/structured-view-block";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { sx, type StyleXValue } from "@/components/aui/utils/stylex";
import { parseInlineRenderToolOutput, type InlineRenderReference } from "@/lib/inline-render/inline-render";
import { parseStructuredViewToolOutput, type StructuredViewSpec } from "@/lib/structured-view/view-spec";
import type { AssistantTraceEntry } from "./assistant-trace-builder";
import { InlineHtmlRender } from "./inline-html-render";

type TurnOutput =
  | { kind: "page"; reference: InlineRenderReference; toolInput?: string }
  | { kind: "view"; id: string; spec: StructuredViewSpec };

/** A retried publication can return the same page. A title is not an identity. */
export function collectTurnOutputs(entries: readonly AssistantTraceEntry[]) {
  const items: TurnOutput[] = [];
  const inlineRenderIds = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== "tool" || entry.part.state !== "output-available") continue;
    const reference = parseInlineRenderToolOutput(entry.part.output);
    if (reference) {
      if (inlineRenderIds.has(reference.renderId)) continue;
      inlineRenderIds.add(reference.renderId);
      items.push({ kind: "page", reference, toolInput: entry.part.input });
    } else {
      const spec = parseStructuredViewToolOutput(entry.part.output);
      if (spec) items.push({ kind: "view", id: entry.id, spec });
    }
  }
  return { items, inlineRenderIds };
}

export function TurnOutputs(props: {
  outputs: ReturnType<typeof collectTurnOutputs>;
  taskId: string;
  turnId: string;
  readOnly?: boolean;
  xstyle?: StyleXValue;
}) {
  const { items, inlineRenderIds } = props.outputs;
  if (!items.length) return null;
  return (
    <div className={sx(styles.list, props.xstyle)} data-turn-outputs="">
      {items.map((item) => item.kind === "view" ? (
        <StructuredViewBlock key={`view-${item.id}`} spec={item.spec} />
      ) : (
        <InlineHtmlRender
          key={item.reference.renderId}
          reference={item.reference}
          taskId={props.taskId}
          turnId={props.turnId}
          readOnly={props.readOnly}
          toolInput={item.toolInput}
          preview={inlineRenderIds.size > 1}
        />
      ))}
    </div>
  );
}

const styles = stylex.create({
  list: {
    display: "grid",
    gap: vars["--aui-space-12"],
    minInlineSize: 0,
  },
});
