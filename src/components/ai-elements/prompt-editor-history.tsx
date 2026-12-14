import { useLayoutEffect, useMemo } from "react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { createEmptyHistoryState, HistoryPlugin } from "@lexical/react/LexicalHistoryPlugin";
import { $getSelection, $isRangeSelection, type EditorState } from "lexical";

// Store immutable states only. Retaining HistoryState directly would keep
// detached editor instances and dispatch undo to the wrong editor.
interface Snapshot {
  current: EditorState;
  undo: EditorState[];
  redo: EditorState[];
}
const saved = new Map<string, Snapshot>();
export function readPromptSnapshot(scope: string | undefined, text: string, readText: () => string) {
  if (!scope || !text) return;
  const prior = saved.get(scope);
  return prior?.current.read(readText) === text ? prior : undefined;
}

export function PromptEditorHistory(props: {
  scope?: string;
  initial?: Snapshot;
  syncTag: string;
  readText: () => string;
  readRange: () => { anchor: number; focus: number };
  writeRange: (anchor: number, focus: number) => void;
}) {
  const [editor] = useLexicalComposerContext();
  const { scope, initial, syncTag, readText, readRange, writeRange } = props;
  const history = useMemo(() => {
    const state = createEmptyHistoryState();
    const bind = (editorState: EditorState) => ({ editorState, editor });
    if (initial) {
      state.current = bind(initial.current);
      state.undoStack = initial.undo.map(bind);
      state.redoStack = initial.redo.map(bind);
    }
    return state;
  }, [editor, initial]);

  useLayoutEffect(() => {
    if (!scope) return;
    saved.delete(scope);
    let current = initial?.current ?? editor.getEditorState();
    let pointer = false;
    const pointerDown = () => { pointer = true; };
    const release = () => { pointer = false; };
    const root = editor.getRootElement();
    const refocus = () => {
      // Keep-alive panes may return without remounting. Chromium otherwise
      // collapses the saved range to the start when focus returns by keyboard.
      if (pointer || editor.isComposing()) return;
      const source = current;
      const savedRange = source.read(readRange);
      if (!source.read(readText)) return;
      queueMicrotask(() => {
        if (!root?.isConnected || document.activeElement !== root || editor.isComposing()) return;
        if (source.read(readText) !== editor.getEditorState().read(readText)) return;
        editor.update(() => { writeRange(savedRange.anchor, savedRange.focus); }, { discrete: true });
      });
    };
    root?.addEventListener("pointerdown", pointerDown);
    root?.addEventListener("pointerup", release);
    root?.addEventListener("pointercancel", release);
    root?.addEventListener("blur", release);
    root?.addEventListener("focus", refocus, true);
    const stop = editor.registerUpdateListener(({ editorState, tags }) => {
      const before = current;
      // Blur clears Lexical's range. Keep the last real selection when the
      // document itself is unchanged.
      if ((root && document.activeElement === root && editorState.read(() => $isRangeSelection($getSelection()))) ||
          editorState.read(readText) !== before.read(readText)) current = editorState;
      if (tags.has(syncTag) && editorState.read(readText) !== before.read(readText)) {
        history.undoStack.length = 0;
        history.redoStack.length = 0;
        history.current = { editor, editorState };
      }
    });
    return () => {
      stop();
      root?.removeEventListener("pointerdown", pointerDown);
      root?.removeEventListener("pointerup", release);
      root?.removeEventListener("pointercancel", release);
      root?.removeEventListener("blur", release);
      root?.removeEventListener("focus", refocus, true);
      const text = current.read(readText);
      if (!text || text.length > 32000) return;
      saved.set(scope, {
        current,
        undo: history.undoStack.slice(-30).map((entry) => entry.editorState),
        redo: history.redoStack.slice(-30).map((entry) => entry.editorState),
      });
      if (saved.size > 12) saved.delete(saved.keys().next().value!);
    };
  }, [editor, history, initial, readText, readRange, writeRange, scope, syncTag]);
  return <HistoryPlugin externalHistoryState={history} />;
}
