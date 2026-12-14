import { i18n, useTranslation } from "@/i18n";
import {
  createContext,
  forwardRef,
  useContext,
  type ClipboardEvent,
  type ForwardedRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { LexicalComposer } from "@lexical/react/LexicalComposer";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { ContentEditable } from "@lexical/react/LexicalContentEditable";
import { LexicalErrorBoundary } from "@lexical/react/LexicalErrorBoundary";
import { PromptEditorHistory, readPromptSnapshot } from "./prompt-editor-history";
import { OnChangePlugin } from "@lexical/react/LexicalOnChangePlugin";
import { PlainTextPlugin } from "@lexical/react/LexicalPlainTextPlugin";
import {
  $applyNodeReplacement,
  $createLineBreakNode,
  $createParagraphNode,
  $createRangeSelection,
  $createTabNode,
  $createTextNode,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_HIGH,
  COMMAND_PRIORITY_LOW,
  DecoratorNode,
  KEY_BACKSPACE_COMMAND,
  KEY_DOWN_COMMAND,
  SELECTION_CHANGE_COMMAND,
  SKIP_DOM_SELECTION_TAG,
  type EditorState,
  type ElementNode,
  type LexicalEditor,
  type LexicalNode,
  type NodeKey,
  type PointType,
  type SerializedLexicalNode,
  type Spread,
  type TextNode,
} from "lexical";
import type { CommandPaletteItem } from "@/lib/commands";
import type { SkillCatalogEntry } from "@/lib/skills/types";
import {
  getPromptTokenSegmentSignature,
  parsePromptTokenSegments,
  type PromptTokenDescriptor,
  type PromptTokenParseOptions,
} from "@/lib/prompt-token-chips";
import type { WorkspaceInformationReferenceOption } from "@/lib/workspace-information-references";
import type { PastedTextBlock } from "@/lib/pasted-text-blocks";
import { coreStyles } from "./ai-element-core.styles";
import {
  lexicalEditorStyles,
  promptEditorTypography,
} from "./prompt-lexical-editor.styles";
import { cx, sx } from "../aui/utils/stylex";
import { registerPromptLexicalPreventedEnterCommand } from "./prompt-lexical-editor.commands";
import { PromptTokenChip } from "./prompt-token-chip";

/**
 * The class Lexical hands to every `<p>` it renders. Exported so a test can
 * assert the editor config still carries it: without it the paragraph keeps the
 * UA margin and the caret detaches from the placeholder.
 */
export const PROMPT_LEXICAL_PARAGRAPH_CLASS = sx(lexicalEditorStyles.paragraph);

const PROMPT_SYNC_TAG = "stave-prompt-sync";
const PROMPT_TOKENIZE_TAG = "stave-prompt-tokenize";

export interface PromptLexicalEditorSelectionRange {
  start: number;
  end: number;
}

export interface PromptLexicalEditorHandle {
  focus: () => void;
  getRootElement: () => HTMLDivElement | null;
  getSelectionRange: () => PromptLexicalEditorSelectionRange;
  setSelectionRange: (start: number, end?: number) => void;
}

interface PromptLexicalEditorProps {
  historyScope?: string;
  value: string;
  selectionRange?: PromptLexicalEditorSelectionRange;
  /**
   * Bump to force a re-sync of `value` into the editor.
   *
   * The sync below is a no-op when the editor text already matches `value`, so
   * a caller that *rejects* an editor change (leaving the DOM ahead of the
   * controlled value) has no other way to ask for the rejected edit to be
   * rolled back.
   */
  syncNonce?: number;
  disabled?: boolean;
  plainText?: boolean;
  minimal?: boolean;
  placeholder?: string;
  className?: string;
  /** The draft breaks a host rule; `errorMessageId` names the message that says which. */
  invalid?: boolean;
  errorMessageId?: string;
  commandPaletteItems?: readonly CommandPaletteItem[];
  skillPaletteItems?: readonly SkillCatalogEntry[];
  workspaceInformationReferenceOptions?: readonly WorkspaceInformationReferenceOption[];
  /** Pasted text the editor shows as one collapsed chip. */
  pastedTextBlocks?: readonly PastedTextBlock[];
  onAttachPastedText?: AttachPastedText;
  onChange: (value: string) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  onPaste?: (event: ClipboardEvent<HTMLDivElement>) => void;
  onSelectionChange?: (range: PromptLexicalEditorSelectionRange) => void;
}

type SerializedPromptTokenNode = Spread<
  {
    kind: PromptTokenDescriptor["kind"];
    token: string;
    label: string;
    detail?: string;
  },
  SerializedLexicalNode
>;

type AttachPastedText = (block: PastedTextBlock, removeBlock: () => boolean) => void;
const AttachPastedTextContext = createContext<AttachPastedText | undefined>(undefined);

function EditablePromptTokenChip({ descriptor, nodeKey }: {
  descriptor: PromptTokenDescriptor;
  nodeKey: NodeKey;
}) {
  const [editor] = useLexicalComposerContext();
  const attach = useContext(AttachPastedTextContext);
  const block = descriptor.pastedTextBlock;
  return (
    <PromptTokenChip
      descriptor={descriptor}
      compact
      xstyle={coreStyles.tokenMargin}
      onAttachAsFile={block && attach ? () => attach(block, () => {
        let removed = false;
        editor.update(() => {
          const node = $getNodeByKey(nodeKey);
          if (!$isPromptTokenNode(node) || node.getDescriptor().pastedTextBlock !== block) return;
          node.remove();
          removed = true;
        }, { discrete: true, tag: SKIP_DOM_SELECTION_TAG });
        return removed;
      }) : undefined}
    />
  );
}

class PromptTokenNode extends DecoratorNode<ReactNode> {
  __descriptor: PromptTokenDescriptor;

  static getType(): string {
    return "prompt-token";
  }

  static clone(node: PromptTokenNode): PromptTokenNode {
    return new PromptTokenNode(node.__descriptor, node.__key);
  }

  static importJSON(
    serializedNode: SerializedPromptTokenNode,
  ): PromptTokenNode {
    return $createPromptTokenNode({
      kind: serializedNode.kind,
      token: serializedNode.token,
      label: serializedNode.label,
      detail: serializedNode.detail,
    });
  }

  constructor(descriptor: PromptTokenDescriptor, key?: NodeKey) {
    super(key);
    this.__descriptor = descriptor;
  }

  createDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = sx(coreStyles.inlineToken);
    return element;
  }

  updateDOM(prevNode: PromptTokenNode): boolean {
    const prev = prevNode.__descriptor;
    const next = this.__descriptor;
    return (
      prev.kind !== next.kind ||
      prev.token !== next.token ||
      prev.label !== next.label ||
      prev.detail !== next.detail
    );
  }

  decorate(): ReactNode {
    return <EditablePromptTokenChip descriptor={this.__descriptor} nodeKey={this.__key} />;
  }

  exportJSON(): SerializedPromptTokenNode {
    return {
      type: "prompt-token",
      version: 1,
      kind: this.__descriptor.kind,
      token: this.__descriptor.token,
      label: this.__descriptor.label,
      ...(this.__descriptor.detail ? { detail: this.__descriptor.detail } : {}),
    };
  }

  getTextContent(): string {
    return this.__descriptor.token;
  }

  getTextContentSize(): number {
    return this.__descriptor.token.length;
  }

  isInline(): boolean {
    return true;
  }

  // Lexical stops the caret at an isolated decorator, so arrow keys could not
  // move past a chip; a non-isolated one is stepped over as a single unit.
  isIsolated(): boolean {
    return false;
  }

  isKeyboardSelectable(): boolean {
    return false;
  }

  getDescriptor(): PromptTokenDescriptor {
    return this.__descriptor;
  }
}

function $createPromptTokenNode(descriptor: PromptTokenDescriptor) {
  return $applyNodeReplacement(new PromptTokenNode(descriptor));
}

function $isPromptTokenNode(
  node: LexicalNode | null | undefined,
): node is PromptTokenNode {
  return node instanceof PromptTokenNode;
}

function appendPlainTextNodes(parent: ElementNode, text: string) {
  if (!text) {
    return;
  }

  for (const part of text.split(/(\n|\t)/)) {
    if (!part) {
      continue;
    }
    if (part === "\n") {
      parent.append($createLineBreakNode());
      continue;
    }
    if (part === "\t") {
      parent.append($createTabNode());
      continue;
    }
    parent.append($createTextNode(part));
  }
}

type EditorTokenParseOptions = PromptTokenParseOptions & { plainText?: boolean };

function editorSegments(value: string, options: EditorTokenParseOptions) {
  return options.plainText ? [{ type: "text" as const, text: value }] : parsePromptTokenSegments(value, options);
}

/** Character offsets of the selection ends; `anchor` comes after `focus` when the selection runs backward. */
interface SelectionOffsets {
  anchor: number;
  focus: number;
}

/**
 * Keep the link under a selection end as text while the user is typing or
 * editing it. When only the selection moved (arrow keys, Shift+arrow, a click),
 * pass the links already shown as chips in `keepLinkChipsAt` so they stay
 * closed; opening one would trap navigation and selection inside its URL.
 */
function withEditingRange(
  options: EditorTokenParseOptions,
  selection: SelectionOffsets,
  keepLinkChipsAt: readonly number[] = [],
): EditorTokenParseOptions {
  if (!options.deferTrailingLinkTokens) {
    return options;
  }
  return {
    ...options,
    editingRange: toSelectionRange(selection),
    keepLinkChipsAt,
  };
}

function writePromptTextToEditor(
  value: string,
  options: EditorTokenParseOptions,
) {
  const root = $getRoot();
  root.clear();

  const paragraph = $createParagraphNode();
  root.append(paragraph);

  for (const segment of editorSegments(value, options)) {
    if (segment.type === "text") {
      appendPlainTextNodes(paragraph, segment.text);
      continue;
    }
    paragraph.append($createPromptTokenNode(segment.descriptor));
  }
}

function getPromptTokenSignatureForText(
  value: string,
  options: EditorTokenParseOptions,
) {
  return getPromptTokenSegmentSignature(
    editorSegments(value, options),
  );
}

function collectPromptTokenNodeSignature(node: LexicalNode, output: string[]) {
  if ($isPromptTokenNode(node)) {
    const descriptor = node.getDescriptor();
    output.push(`${descriptor.kind}:${descriptor.token}:${descriptor.label}`);
    return;
  }
  if (!$isElementNode(node)) {
    return;
  }
  for (const child of node.getChildren()) {
    collectPromptTokenNodeSignature(child, output);
  }
}

function getPromptTokenSignatureInEditor() {
  const output: string[] = [];
  collectPromptTokenNodeSignature($getRoot(), output);
  return output.join("|");
}

function getPromptTextContentFromElement(element: ElementNode, trimEnd = false): string {
  const children = element.getChildren();
  const separator = element.getKey() === "root" ? "\n" : "";
  let suffix = "";
  for (let index = children.length - 1; index >= 0; index--) {
    const child = children[index]!;
    const trimChild = trimEnd && !suffix;
    const text = $isElementNode(child)
      ? getPromptTextContentFromElement(child, trimChild)
      : child.getTextContent();
    // Trim trailing editor line breaks while preserving the bytes inside a chip.
    if (trimChild && !$isPromptTokenNode(child) && !$isElementNode(child)) {
      suffix = text.replace(/\n+$/, "");
    } else {
      suffix = text + (!trimChild && index < children.length - 1 ? separator : "") + suffix;
    }
  }
  return suffix;
}

function getEditorTextContent() {
  return getPromptTextContentFromElement($getRoot(), true);
}

function getCharacterOffsetForElementPoint(
  element: ElementNode,
  targetOffset: number,
) {
  return element
    .getChildren()
    .slice(0, targetOffset)
    .reduce((total, child) => total + child.getTextContentSize(), 0);
}

function getCharacterOffsetForSelectionPoint(args: {
  element: ElementNode;
  key: NodeKey;
  offset: number;
  type: "text" | "element";
}): number | null {
  if (args.element.getKey() === args.key && args.type === "element") {
    return getCharacterOffsetForElementPoint(args.element, args.offset);
  }

  let consumed = 0;
  for (const child of args.element.getChildren()) {
    const size = child.getTextContentSize();
    if ($isElementNode(child)) {
      // Recurse even when the point is on this element: an element point
      // counts only the children before its offset, not the whole element.
      const nestedOffset = getCharacterOffsetForSelectionPoint({
        element: child,
        key: args.key,
        offset: args.offset,
        type: args.type,
      });
      if (nestedOffset !== null) {
        return consumed + nestedOffset;
      }
    } else if (child.getKey() === args.key) {
      if ($isTextNode(child)) {
        return consumed + Math.max(0, Math.min(args.offset, size));
      }
      return consumed + (args.offset > 0 ? size : 0);
    }
    consumed += size;
  }

  return null;
}

/** Start offsets of the link chips in the editor, counted like selection offsets. */
function getLinkChipStartOffsets(): number[] {
  const starts: number[] = [];
  let consumed = 0;
  const visit = (element: ElementNode) => {
    for (const child of element.getChildren()) {
      if ($isElementNode(child)) {
        visit(child);
        continue;
      }
      if ($isPromptTokenNode(child) && child.getDescriptor().kind === "link") {
        starts.push(consumed);
      }
      consumed += child.getTextContentSize();
    }
  };
  visit($getRoot());
  return starts;
}

function getSelectionSnapshotFromEditorState(): SelectionOffsets {
  const selection = $getSelection();
  const textLength = getEditorTextContent().length;
  if (!$isRangeSelection(selection)) {
    return { anchor: textLength, focus: textLength };
  }
  const root = $getRoot();
  const offsetOf = (point: PointType) => {
    const offset =
      getCharacterOffsetForSelectionPoint({
        element: root,
        key: point.key,
        offset: point.offset,
        type: point.type,
      }) ?? textLength;
    return Math.max(0, Math.min(offset, textLength));
  };
  return {
    anchor: offsetOf(selection.anchor),
    focus: offsetOf(selection.focus),
  };
}

function toSelectionRange(selection: SelectionOffsets): PromptLexicalEditorSelectionRange {
  return {
    start: Math.min(selection.anchor, selection.focus),
    end: Math.max(selection.anchor, selection.focus),
  };
}

function getSelectionRangeFromEditorState(): PromptLexicalEditorSelectionRange {
  return toSelectionRange(getSelectionSnapshotFromEditorState());
}

function resolvePointAtCharacterOffset(
  element: ElementNode,
  targetOffset: number,
): { key: NodeKey; offset: number; type: "text" | "element" } {
  const children = element.getChildren();
  let consumed = 0;

  for (let index = 0; index < children.length; index += 1) {
    const child = children[index];
    if (!child) {
      continue;
    }
    const size = child.getTextContentSize();
    if ($isTextNode(child)) {
      if (targetOffset <= consumed + size) {
        return {
          key: child.getKey(),
          offset: Math.max(0, Math.min(size, targetOffset - consumed)),
          type: "text",
        };
      }
      consumed += size;
      continue;
    }

    if ($isElementNode(child)) {
      if (targetOffset <= consumed + size) {
        return resolvePointAtCharacterOffset(child, targetOffset - consumed);
      }
      consumed += size;
      continue;
    }

    if (targetOffset <= consumed) {
      return { key: element.getKey(), offset: index, type: "element" };
    }
    if (targetOffset <= consumed + size) {
      return { key: element.getKey(), offset: index + 1, type: "element" };
    }
    consumed += size;
  }

  return {
    key: element.getKey(),
    offset: children.length,
    type: "element",
  };
}

/** Places the anchor at `anchorOffset` and the focus at `focusOffset`, so a backward selection stays backward. */
function setSelectionFromCharacterRange(anchorOffset: number, focusOffset: number) {
  const root = $getRoot();
  const textLength = getEditorTextContent().length;
  const clampedAnchor = Math.max(0, Math.min(anchorOffset, textLength));
  const clampedFocus = Math.max(0, Math.min(focusOffset, textLength));
  const anchor = resolvePointAtCharacterOffset(root, clampedAnchor);
  const focus = resolvePointAtCharacterOffset(root, clampedFocus);
  const selection = $createRangeSelection();

  selection.anchor.set(anchor.key, anchor.offset, anchor.type);
  selection.focus.set(focus.key, focus.offset, focus.type);
  $setSelection(selection);
}

function getPromptTokenDeletionBeforeSelection(): {
  tokenNode: PromptTokenNode;
  textNodeBeforeCaret?: TextNode;
  textCharactersBeforeCaret: number;
} | null {
  const selection = $getSelection();
  if (!$isRangeSelection(selection) || !selection.isCollapsed()) {
    return null;
  }

  if (selection.anchor.type === "text") {
    const node = selection.anchor.getNode();
    if (!$isTextNode(node)) {
      return null;
    }

    const textBeforeCaret = node
      .getTextContent()
      .slice(0, selection.anchor.offset);
    if (textBeforeCaret && !/^\s+$/.test(textBeforeCaret)) {
      return null;
    }

    const previousSibling = node.getPreviousSibling();
    if (!$isPromptTokenNode(previousSibling)) {
      return null;
    }

    return {
      tokenNode: previousSibling,
      textNodeBeforeCaret: node,
      textCharactersBeforeCaret: selection.anchor.offset,
    };
  }

  const node = selection.anchor.getNode();
  if (!$isElementNode(node)) {
    return null;
  }

  const previousSibling = node.getChildren()[selection.anchor.offset - 1];
  if ($isPromptTokenNode(previousSibling)) {
    return {
      tokenNode: previousSibling,
      textCharactersBeforeCaret: 0,
    };
  }

  if (!$isTextNode(previousSibling)) {
    return null;
  }

  const text = previousSibling.getTextContent();
  if (!/^\s+$/.test(text)) {
    return null;
  }

  const tokenNode = previousSibling.getPreviousSibling();
  if (!$isPromptTokenNode(tokenNode)) {
    return null;
  }

  return {
    tokenNode,
    textNodeBeforeCaret: previousSibling,
    textCharactersBeforeCaret: text.length,
  };
}

function deletePromptTokenBeforeSelection() {
  const deletion = getPromptTokenDeletionBeforeSelection();
  if (!deletion) {
    return false;
  }
  // Backspace over the space after a link chip deletes only that space, like
  // plain text; the edit leaves the caret at the end of the URL, which turns
  // it back into editable text instead of disappearing with the chip.
  if (
    deletion.tokenNode.getDescriptor().kind === "link" &&
    deletion.textCharactersBeforeCaret > 0
  ) {
    return false;
  }

  const selectionRange = getSelectionRangeFromEditorState();
  const tokenCharacterCount = deletion.tokenNode.getTextContentSize();
  const nextCaretIndex = Math.max(
    0,
    selectionRange.start -
      tokenCharacterCount -
      deletion.textCharactersBeforeCaret,
  );

  if (deletion.textNodeBeforeCaret) {
    const text = deletion.textNodeBeforeCaret.getTextContent();
    const nextText = text.slice(deletion.textCharactersBeforeCaret);
    if (nextText) {
      deletion.textNodeBeforeCaret.setTextContent(nextText);
    } else {
      deletion.textNodeBeforeCaret.remove();
    }
  }
  deletion.tokenNode.remove();
  setSelectionFromCharacterRange(nextCaretIndex, nextCaretIndex);
  return true;
}

function PromptLexicalEditablePlugin(args: { disabled?: boolean }) {
  useTranslation();
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    editor.setEditable(!args.disabled);
  }, [args.disabled, editor]);

  return null;
}

function PromptLexicalSelectionPlugin(args: {
  onSelectionChange?: (range: PromptLexicalEditorSelectionRange) => void;
}) {
  useTranslation();
  const [editor] = useLexicalComposerContext();
  const onSelectionChangeRef = useRef(args.onSelectionChange);
  onSelectionChangeRef.current = args.onSelectionChange;

  useEffect(
    () =>
      editor.registerCommand(
        SELECTION_CHANGE_COMMAND,
        () => {
          const range = editor.read("pending", () => getSelectionRangeFromEditorState());
          onSelectionChangeRef.current?.(range);
          return false;
        },
        COMMAND_PRIORITY_LOW,
      ),
    [editor],
  );

  return null;
}

function PromptLexicalTokenDeletionPlugin() {
  useTranslation();
  const [editor] = useLexicalComposerContext();

  useEffect(
    () =>
      editor.registerCommand(
        KEY_BACKSPACE_COMMAND,
        (event) => {
          const deleted = deletePromptTokenBeforeSelection();
          if (!deleted) {
            return false;
          }
          event?.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    [editor],
  );

  return null;
}

function PromptLexicalPreventedEnterPlugin() {
  useTranslation();
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const unregisterEnter = registerPromptLexicalPreventedEnterCommand(editor);
    // A focusable decorator owns its keystrokes. Let the menu and browser
    // handle them without dispatching editor shortcuts such as Insert Line Break.
    const unregisterChipKeys = editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => event.target instanceof HTMLElement && Boolean(event.target.closest("button[data-pasted-text-block]")),
      COMMAND_PRIORITY_HIGH,
    );
    return () => {
      unregisterEnter();
      unregisterChipKeys();
    };
  }, [editor]);

  return null;
}

function PromptLexicalImperativePlugin(args: {
  forwardedRef: ForwardedRef<PromptLexicalEditorHandle>;
}) {
  useTranslation();
  const [editor] = useLexicalComposerContext();

  useImperativeHandle(
    args.forwardedRef,
    () => ({
      focus: () => {
        editor.focus();
      },
      getRootElement: () => editor.getRootElement() as HTMLDivElement | null,
      // A palette key can arrive before the selection update commits.
      getSelectionRange: () =>
        editor.read("pending", () => getSelectionRangeFromEditorState()),
      setSelectionRange: (start: number, end = start) => {
        editor.update(() => setSelectionFromCharacterRange(start, end), {
          discrete: true,
        });
        editor.focus();
      },
    }),
    [args.forwardedRef, editor],
  );

  return null;
}

function PromptLexicalExternalSyncPlugin(args: {
  value: string;
  selectionRange?: PromptLexicalEditorSelectionRange;
  syncNonce?: number;
  tokenOptions: EditorTokenParseOptions;
}) {
  useTranslation();
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const snapshot = editor.getEditorState().read(() => ({
      text: getEditorTextContent(),
      tokenSignature: getPromptTokenSignatureInEditor(),
      selection: getSelectionSnapshotFromEditorState(),
      linkChipStarts: getLinkChipStartOffsets(),
    }));
    const textUnchanged = snapshot.text === args.value;
    const externalRange = args.selectionRange ?? {
      start: args.value.length,
      end: args.value.length,
    };
    const nextSelection: SelectionOffsets = textUnchanged
      ? snapshot.selection
      : { anchor: externalRange.start, focus: externalRange.end };
    const tokenOptions = withEditingRange(
      args.tokenOptions,
      nextSelection,
      textUnchanged ? snapshot.linkChipStarts : [],
    );
    const expectedTokenSignature = getPromptTokenSignatureForText(
      args.value,
      tokenOptions,
    );

    if (
      snapshot.text === args.value &&
      snapshot.tokenSignature === expectedTokenSignature
    ) {
      return;
    }

    editor.update(
      () => {
        writePromptTextToEditor(args.value, tokenOptions);
        setSelectionFromCharacterRange(nextSelection.anchor, nextSelection.focus);
      },
      { tag: PROMPT_SYNC_TAG },
    );
  }, [
    args.selectionRange,
    args.syncNonce,
    args.tokenOptions,
    args.value,
    editor,
  ]);

  return null;
}

function PromptLexicalChangePlugin(args: {
  value: string;
  tokenOptions: EditorTokenParseOptions;
  onChange: (value: string) => void;
  onSelectionChange?: (range: PromptLexicalEditorSelectionRange) => void;
}) {
  useTranslation();
  const valueRef = useRef(args.value);
  const tokenOptionsRef = useRef(args.tokenOptions);
  const onChangeRef = useRef(args.onChange);
  const onSelectionChangeRef = useRef(args.onSelectionChange);
  valueRef.current = args.value;
  tokenOptionsRef.current = args.tokenOptions;
  onChangeRef.current = args.onChange;
  onSelectionChangeRef.current = args.onSelectionChange;

  return (
    <OnChangePlugin
      ignoreSelectionChange={false}
      onChange={(
        editorState: EditorState,
        editor: LexicalEditor,
        tags: Set<string>,
      ) => {
        if (tags.has(PROMPT_SYNC_TAG) || tags.has(PROMPT_TOKENIZE_TAG)) {
          return;
        }

        const snapshot = editorState.read(() => ({
          text: getEditorTextContent(),
          tokenSignature: getPromptTokenSignatureInEditor(),
          selection: getSelectionSnapshotFromEditorState(),
          linkChipStarts: getLinkChipStartOffsets(),
        }));
        const textChanged = snapshot.text !== valueRef.current;
        onSelectionChangeRef.current?.(toSelectionRange(snapshot.selection));
        if (textChanged) {
          onChangeRef.current(snapshot.text);
        }

        // Runs on selection-only changes too, so a link the user typed chips
        // once the caret leaves it. Moving or selecting back onto a chip keeps it.
        const tokenOptions = withEditingRange(
          tokenOptionsRef.current,
          snapshot.selection,
          textChanged ? [] : snapshot.linkChipStarts,
        );
        const expectedTokenSignature = getPromptTokenSignatureForText(
          snapshot.text,
          tokenOptions,
        );
        if (snapshot.tokenSignature === expectedTokenSignature) {
          return;
        }

        editor.update(
          () => {
            writePromptTextToEditor(snapshot.text, tokenOptions);
            setSelectionFromCharacterRange(
              snapshot.selection.anchor,
              snapshot.selection.focus,
            );
          },
          { tag: PROMPT_TOKENIZE_TAG },
        );
      }}
    />
  );
}

export const PromptLexicalEditor = forwardRef<
  PromptLexicalEditorHandle,
  PromptLexicalEditorProps
>(function PromptLexicalEditor(props, ref) {
  useTranslation();
  const tokenOptions = useMemo<EditorTokenParseOptions>(
    () => ({
      plainText: props.plainText,
      commandPaletteItems: props.commandPaletteItems,
      skillPaletteItems: props.skillPaletteItems,
      workspaceInformationReferenceOptions:
        props.workspaceInformationReferenceOptions,
      allowGenericCommandTokens: false,
      allowGenericSkillTokens: false,
      allowGenericLinkTokens: true,
      deferTrailingLinkTokens: true,
      pastedTextBlocks: props.pastedTextBlocks,
    }),
    [
      props.pastedTextBlocks,
      props.plainText,
      props.commandPaletteItems,
      props.skillPaletteItems,
      props.workspaceInformationReferenceOptions,
    ],
  );
  const [prior] = useState(() => readPromptSnapshot(props.historyScope, props.value, getEditorTextContent));
  const initialConfig = useMemo(
    () => ({
      namespace: "StavePromptInput",
      // Lexical emits bare `<p>` elements; without a theme class they keep the
      // UA's `margin-block: 1em` and the caret starts one line below the
      // placeholder. See `lexicalEditorStyles.paragraph`.
      theme: { paragraph: PROMPT_LEXICAL_PARAGRAPH_CLASS },
      editable: !props.disabled,
      nodes: [PromptTokenNode],
      onError: (error: Error) => {
        throw error;
      },
      editorState: prior?.current ?? (() => {
        writePromptTextToEditor(props.value, tokenOptions);
        $getRoot().selectEnd();
      }),
    }),
    [],
  );

  const placeholder = props.placeholder?.trim() ? props.placeholder : null;

  const composer = (
    <LexicalComposer initialConfig={initialConfig}>
      <div className={sx(lexicalEditorStyles.wrapper)}>
        <PlainTextPlugin
          contentEditable={
            <ContentEditable
              aria-label={i18n.t("composer:promptLexicalEditor.ariaLabel")}
              aria-multiline="true"
              aria-disabled={props.disabled}
              aria-invalid={props.invalid || undefined}
              aria-describedby={props.errorMessageId}
              className={cx(sx(lexicalEditorStyles.editable), props.className)}
              data-prompt-lexical-editor="true"
              onBlur={props.onBlur}
              onFocus={props.onFocus}
              onKeyDownCapture={(event) => {
                if (event.target === event.currentTarget) props.onKeyDown?.(event);
              }}
              onPasteCapture={props.onPaste}
              spellCheck={false}
            />
          }
          placeholder={
            placeholder ? (
              <div
                data-prompt-lexical-placeholder="true"
                className={sx(
                  lexicalEditorStyles.placeholder,
                  props.minimal
                    ? promptEditorTypography.minimal
                    : promptEditorTypography.default,
                  props.minimal
                    ? null
                    : lexicalEditorStyles.placeholderDefaultColor,
                )}
              >
                {placeholder}
              </div>
            ) : null
          }
          ErrorBoundary={LexicalErrorBoundary}
        />
      </div>
      <PromptEditorHistory initial={prior} scope={props.historyScope} syncTag={PROMPT_SYNC_TAG} readText={getEditorTextContent}
        readRange={getSelectionSnapshotFromEditorState} writeRange={setSelectionFromCharacterRange} />
      <PromptLexicalEditablePlugin disabled={props.disabled} />
      <PromptLexicalSelectionPlugin
        onSelectionChange={props.onSelectionChange}
      />
      <PromptLexicalPreventedEnterPlugin />
      <PromptLexicalTokenDeletionPlugin />
      <PromptLexicalImperativePlugin forwardedRef={ref} />
      <PromptLexicalExternalSyncPlugin
        value={props.value}
        selectionRange={props.selectionRange}
        syncNonce={props.syncNonce}
        tokenOptions={tokenOptions}
      />
      <PromptLexicalChangePlugin
        value={props.value}
        tokenOptions={tokenOptions}
        onChange={props.onChange}
        onSelectionChange={props.onSelectionChange}
      />
    </LexicalComposer>
  );

  return (
    <AttachPastedTextContext.Provider value={props.disabled ? undefined : props.onAttachPastedText}>
      {composer}
    </AttachPastedTextContext.Provider>
  );
});
