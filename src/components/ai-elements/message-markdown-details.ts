import type { Parent, Root, RootContent } from "mdast";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import remarkParse from "remark-parse";
import { unified } from "unified";

/**
 * `<details>` appendices in a reply.
 *
 * A reply renders no HTML: a tag is shown as the text it is. The one
 * exception is an appendix the author marks with `<details>` and an optional
 * `<summary>`, which folds. Only the bare tags are recognized: `<details>` or
 * `<details open>`, and a `<summary>` whose content becomes plain text. Any
 * other attribute (`<details onclick=…>`) leaves the tag as text, and the
 * appendix's body is Markdown like the rest of the reply.
 */

const DETAILS_OPENING = /^\s*<details(\s+open(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))?)?\s*>/i;
const SUMMARY = /^\s*<summary\s*>([\s\S]*?)<\/summary\s*>/i;
/** Any `<details …>` or `</details>` tag; depth counts every one, as HTML would nest them. */
const DETAILS_TAG = /<(\/?)details\b[^>]*>/gi;

export const DETAILS_SUMMARY_MAX_CHARS = 200;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

/** A summary's markup as plain text: tags dropped, the common entities decoded. */
export function summaryPlainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|apos|#39);/g, (_, name: string) => ENTITIES[name] ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, DETAILS_SUMMARY_MAX_CHARS);
}

export interface DetailsOpening {
  open: boolean;
  summary: string;
  /** The HTML node's text after the opening tag and summary. */
  rest: string;
}

/** The opening of an appendix at the start of an HTML node, or null. */
export function parseDetailsOpening(html: string): DetailsOpening | null {
  const opening = DETAILS_OPENING.exec(html);
  if (!opening) return null;
  let rest = html.slice(opening[0].length);
  let summary = "";
  const summaryMatch = SUMMARY.exec(rest);
  if (summaryMatch) {
    summary = summaryPlainText(summaryMatch[1] ?? "");
    rest = rest.slice(summaryMatch[0].length);
  }
  return { open: Boolean(opening[1]), summary, rest };
}

/** How far an HTML node moves the appendix depth: openings minus closings. */
export function detailsDepthChange(html: string): number {
  let change = 0;
  for (const match of html.matchAll(DETAILS_TAG)) change += match[1] ? -1 : 1;
  return change;
}

/** The `</details>` in `html` that closes an appendix already `depth` levels in. */
function closingTag(html: string, depth: number): { index: number; end: number } | null {
  let level = depth;
  for (const match of html.matchAll(DETAILS_TAG)) {
    if (!match[1]) {
      level += 1;
      continue;
    }
    if (level === 0) return { index: match.index, end: match.index + match[0].length };
    level -= 1;
  }
  return null;
}

const fragmentParser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).freeze();

function stripPositions(node: { position?: unknown; children?: unknown[] }) {
  delete node.position;
  for (const child of node.children ?? []) stripPositions(child as typeof node);
}

/**
 * Markdown written inside an HTML node (`<details>` and its body without a
 * blank line between). Its positions are dropped: they count from the
 * fragment, not from the reply.
 */
function parseFragment(markdown: string): RootContent[] {
  if (!markdown.trim()) return [];
  const tree = fragmentParser.parse(markdown);
  stripPositions(tree as never);
  return tree.children;
}

/** The mdast node an appendix becomes; `data.hName` makes it a `<details>` element. */
function detailsNode(opening: DetailsOpening, content: RootContent[]): RootContent {
  return {
    type: "staveDetails",
    data: {
      hName: "details",
      hProperties: opening.open ? { open: true } : {},
    },
    children: [
      {
        type: "staveDetailsSummary",
        data: { hName: "summary" },
        children: opening.summary ? [{ type: "text", value: opening.summary }] : [],
      },
      ...content,
    ],
  } as unknown as RootContent;
}

/**
 * The appendix that opens at `children[start]`: its content up to the matching
 * `</details>` (or the end, while a reply is still writing it), the index
 * after it, and any text after the closing tag in the same HTML node.
 */
function collectDetails(
  children: readonly RootContent[],
  start: number,
  opening: DetailsOpening,
): { node: RootContent; next: number; leftover: string } {
  const inline = closingTag(opening.rest, 0);
  if (inline) {
    return {
      node: detailsNode(opening, wrapped(parseFragment(opening.rest.slice(0, inline.index)))),
      next: start + 1,
      leftover: opening.rest.slice(inline.end),
    };
  }
  const content: RootContent[] = parseFragment(opening.rest);
  let depth = detailsDepthChange(opening.rest);
  for (let index = start + 1; index < children.length; index += 1) {
    const node = children[index]!;
    if (node.type === "html") {
      const close = closingTag(node.value, depth);
      if (close) {
        content.push(...parseFragment(node.value.slice(0, close.index)));
        return {
          node: detailsNode(opening, wrapped(content)),
          next: index + 1,
          leftover: node.value.slice(close.end),
        };
      }
      depth += detailsDepthChange(node.value);
    }
    content.push(node);
  }
  return { node: detailsNode(opening, wrapped(content)), next: children.length, leftover: "" };
}

function wrapped(children: RootContent[]): RootContent[] {
  const parent = { type: "root", children } as Root;
  wrapDetails(parent);
  return parent.children;
}

function wrapDetails(parent: Parent) {
  const next: RootContent[] = [];
  const children = [...(parent.children as RootContent[])];
  for (let index = 0; index < children.length; index += 1) {
    const node = children[index]!;
    const opening = node.type === "html" ? parseDetailsOpening(node.value) : null;
    if (opening) {
      const collected = collectDetails(children, index, opening);
      next.push(collected.node);
      index = collected.next - 1;
      // Text after the closing tag is read again: it can open the next appendix.
      if (collected.leftover.trim()) {
        children[index] = { type: "html", value: collected.leftover.trim() };
        index -= 1;
      }
      continue;
    }
    if ("children" in node && node.type !== "paragraph" && node.type !== "heading" && node.type !== "tableCell") {
      wrapDetails(node as Parent);
    }
    next.push(node);
  }
  parent.children = next as Parent["children"];
}

/** Folds each `<details>` appendix into one node (see the module comment). */
export function remarkDetailsAppendix() {
  return (tree: Root) => wrapDetails(tree);
}
