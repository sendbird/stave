import { shallow } from "zustand/vanilla/shallow";
import { useTurnSnapshotCatalogView } from "./turn-snapshot-catalog";
import { useAppStore } from "@/store/app.store";
import { i18n, useTranslation } from "@/i18n";
import { Button as AuiButton } from "@/components/aui/components/Button";
import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { ModelIcon } from "@/components/ai-elements";
import { UI_ELEVATION_CLASS, UI_LAYER_CLASS } from "@/lib/ui-layers";
import { cx, sx } from "@/components/aui/utils/stylex";
import { focusRing } from "@/components/aui/recipes/focus-ring";
import { ConversationTurnActions } from "./ConversationTurnActions";
import { conversationTurnRailStyles as styles } from "./conversation-turn-rail.styles";
import {
  getConversationRailTickScale,
  type ConversationTurnRailItem,
} from "./conversation-turn-rail.utils";

interface ConversationTurnRailProps {
  taskId: string;
  items: ConversationTurnRailItem[];
  hasEarlierMessages?: boolean;
  onNavigate: (item: ConversationTurnRailItem) => void;
}

export interface ConversationTurnRailHandle {
  setActiveMessageId: (messageId: string) => void;
}

const TurnRail = forwardRef<
  ConversationTurnRailHandle,
  ConversationTurnRailProps
>(function ConversationTurnRail(props, forwardedRef) {
  useTranslation();
  const uid = useId();
  const workspaceId = useAppStore(state => state.taskWorkspaceIdById[props.taskId]);
  const catalog = useTurnSnapshotCatalogView(workspaceId, props.taskId);
  const restorePoints = useMemo(() => props.items.filter(item =>
    item.turnId && catalog.snapshotTurnIds.has(item.turnId)), [catalog, props.items]);
  const rootRef = useRef<HTMLElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const triggerRefs = useRef(new Map<string, HTMLElement>());
  const suppressNextFocusPreviewRef = useRef(false);
  const [marks, setMarks] = useState<Set<string>>(() => new Set());
  const [origin, setOrigin] = useState<string>();
  useEffect(() => { setMarks(new Set()); setOrigin(undefined); }, [props.taskId]);
  const [railHovered, setRailHovered] = useState(false);
  const [hoveredMessageId, setHoveredMessageId] = useState<string | null>(null);
  const [focusedMessageId, setFocusedMessageId] = useState<string | null>(null);
  const [pinnedMessageId, setPinnedMessageId] = useState<string | null>(null);
  const [actionDialogOpen, setActionDialogOpen] = useState(false);
  const [lastPreviewMessageId, setLastPreviewMessageId] = useState<
    string | null
  >(null);
  const [rovingMessageId, setRovingMessageId] = useState<string | null>(
    props.items.at(-1)?.messageId ?? null,
  );
  const [activeMessageId, setActiveMessageId] = useState<string | undefined>(
    () => props.items.at(-1)?.messageId,
  );
  const [previewTop, setPreviewTop] = useState<number | null>(null);

  const itemByMessageId = useMemo(
    () => new Map(props.items.map((item) => [item.messageId, item] as const)),
    [props.items],
  );
  const displayedMessageId =
    hoveredMessageId ?? focusedMessageId ?? pinnedMessageId;
  const displayedItem = displayedMessageId
    ? itemByMessageId.get(displayedMessageId)
    : undefined;
  const renderedItem =
    displayedItem ??
    (lastPreviewMessageId
      ? itemByMessageId.get(lastPreviewMessageId)
      : undefined);
  const displayedIndex = displayedMessageId
    ? props.items.findIndex((item) => item.messageId === displayedMessageId)
    : -1;
  const surfaceVisible = railHovered || Boolean(displayedMessageId);

  useImperativeHandle(forwardedRef, () => ({ setActiveMessageId }), []);

  const updatePreviewPosition = useCallback(() => {
    if (!displayedMessageId) {
      return;
    }
    const root = rootRef.current;
    const trigger = triggerRefs.current.get(displayedMessageId);
    if (!root || !trigger) {
      return;
    }

    const rootRect = root.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    const cardHeight = previewRef.current?.getBoundingClientRect().height ?? 0;
    const desiredTop = triggerRect.top + triggerRect.height / 2 - rootRect.top;
    const halfCardHeight = Math.min(cardHeight / 2, rootRect.height / 2);
    const minimumTop = halfCardHeight + 4;
    const maximumTop = Math.max(
      minimumTop,
      rootRect.height - halfCardHeight - 4,
    );
    const nextTop = Math.min(maximumTop, Math.max(minimumTop, desiredTop));
    setPreviewTop((current) =>
      current !== null && Math.abs(current - nextTop) < 0.5 ? current : nextTop,
    );
  }, [displayedMessageId]);

  useEffect(() => {
    if (!displayedMessageId) {
      return;
    }
    setLastPreviewMessageId(displayedMessageId);
    updatePreviewPosition();

    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(updatePreviewPosition);
    if (rootRef.current) {
      observer.observe(rootRef.current);
    }
    if (previewRef.current) {
      observer.observe(previewRef.current);
    }
    return () => observer.disconnect();
  }, [displayedMessageId, updatePreviewPosition]);

  useEffect(() => {
    setActiveMessageId((current) =>
      current && itemByMessageId.has(current)
        ? current
        : props.items.at(-1)?.messageId,
    );
    const currentRovingIsValid =
      rovingMessageId && itemByMessageId.has(rovingMessageId);
    if (currentRovingIsValid) {
      return;
    }
    setRovingMessageId(
      activeMessageId ?? props.items.at(-1)?.messageId ?? null,
    );
  }, [activeMessageId, itemByMessageId, props.items, rovingMessageId]);

  useEffect(() => {
    const root = rootRef.current;
    if (root?.contains(document.activeElement)) {
      return;
    }
    const nextRovingMessageId =
      activeMessageId ?? props.items.at(-1)?.messageId ?? null;
    setRovingMessageId(nextRovingMessageId);

    const viewport = viewportRef.current;
    const trigger = nextRovingMessageId
      ? triggerRefs.current.get(nextRovingMessageId)
      : undefined;
    if (!viewport || !trigger) {
      return;
    }
    const triggerTop = trigger.offsetTop;
    const triggerBottom = triggerTop + trigger.offsetHeight;
    if (triggerTop < viewport.scrollTop) {
      viewport.scrollTop = triggerTop;
    } else if (triggerBottom > viewport.scrollTop + viewport.clientHeight) {
      viewport.scrollTop = triggerBottom - viewport.clientHeight;
    }
  }, [activeMessageId, props.items]);

  useEffect(() => {
    if (!displayedMessageId) {
      return;
    }
    const handleOutsidePointerDown = (event: PointerEvent) => {
      if (actionDialogOpen) {
        return;
      }
      const target = event.target;
      if (!(target instanceof Node) || rootRef.current?.contains(target)) {
        return;
      }
      setHoveredMessageId(null);
      setFocusedMessageId(null);
      setPinnedMessageId(null);
      const activeElement = document.activeElement;
      if (
        activeElement instanceof HTMLElement &&
        rootRef.current?.contains(activeElement)
      ) {
        activeElement.blur();
      }
    };
    document.addEventListener("pointerdown", handleOutsidePointerDown, true);
    return () => {
      document.removeEventListener(
        "pointerdown",
        handleOutsidePointerDown,
        true,
      );
    };
  }, [actionDialogOpen, displayedMessageId]);

  if (props.items.length < 2) {
    return null;
  }

  function focusItem(index: number) {
    const item = props.items[index];
    if (!item) {
      return;
    }
    setRovingMessageId(item.messageId);
    setFocusedMessageId(item.messageId);
    triggerRefs.current.get(item.messageId)?.focus();
  }

  function handleTriggerKeyDown(
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) {
    let nextIndex: number | null = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      nextIndex = (index + 1) % props.items.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      nextIndex = (index - 1 + props.items.length) % props.items.length;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = props.items.length - 1;
    }
    if (nextIndex === null) {
      return;
    }
    event.preventDefault();
    focusItem(nextIndex);
  }

  function closePreviewAndRestoreFocus() {
    const trigger = displayedMessageId
      ? triggerRefs.current.get(displayedMessageId)
      : undefined;
    setHoveredMessageId(null);
    setFocusedMessageId(null);
    setPinnedMessageId(null);
    if (trigger && document.activeElement !== trigger) {
      suppressNextFocusPreviewRef.current = true;
      window.requestAnimationFrame(() => trigger.focus());
    }
  }

  const previewId = `conversation-turn-preview-${uid}`;

  return (
    <aside
      ref={rootRef}
      data-testid="conversation-turn-rail"
      aria-label={i18n.t("session:conversationTurnRail.ariaLabel")}
      className={cx(
        // The rail floats over the conversation, so only its own affordances
        // (tick hit strips and the open preview) may capture pointer events.
        // Everything else stays transparent to clicks, drags, and wheel.
        UI_LAYER_CLASS.sessionFloater,
        sx(styles.root),
      )}
      onPointerEnter={(event) => {
        if (event.pointerType !== "touch") {
          setRailHovered(true);
        }
      }}
      onPointerLeave={() => {
        setRailHovered(false);
        setHoveredMessageId(null);
      }}
      onBlur={(event) => {
        const nextFocused = event.relatedTarget;
        if (
          !actionDialogOpen &&
          (!(nextFocused instanceof Node) ||
            !event.currentTarget.contains(nextFocused))
        ) {
          setFocusedMessageId(null);
        }
      }}
      onKeyDownCapture={(event) => {
        if (event.key === "Escape" && displayedMessageId) {
          event.preventDefault();
          event.stopPropagation();
          closePreviewAndRestoreFocus();
        }
      }}
    >
      <div
        ref={viewportRef}
        role="toolbar"
        aria-label={i18n.t("session:conversationTurnRail.ariaLabel2")}
        aria-orientation="vertical"
        data-surface={surfaceVisible ? "visible" : "hidden"}
        className={sx(
          styles.viewport,
          surfaceVisible ? styles.viewportVisible : styles.viewportHidden,
        )}
        onScroll={updatePreviewPosition}
      >
        <div className={sx(styles.tickColumn)}>
          {props.items.map((item, index) => {
            const active = item.messageId === activeMessageId;
            const displayed = item.messageId === displayedMessageId;
            const scale = getConversationRailTickScale({
              index,
              displayedIndex,
              active,
            });
            const triggerId = `conversation-turn-trigger-${uid}-${index}`;
            const positionLabel = props.hasEarlierMessages
              ? i18n.t("session:conversationTurnRail.positionLabel", { value1: index + 1, value2: props.items.length })
              : i18n.t("session:conversationTurnRail.positionLabel2", { value1: index + 1, value2: props.items.length });
            return (
              <AuiButton
                layout="host"
                key={item.messageId}
                ref={(node) => {
                  if (node) {
                    triggerRefs.current.set(item.messageId, node);
                  } else {
                    triggerRefs.current.delete(item.messageId);
                  }
                }}
                id={triggerId}
                type="button"
                tabIndex={rovingMessageId === item.messageId ? 0 : -1}
                aria-label={`${positionLabel}: ${item.promptPreview}. ${item.responsePreview}`}
                aria-current={active ? "step" : undefined}
                aria-expanded={displayed}
                aria-controls={displayed ? previewId : undefined}
                data-turn-rail-message-id={item.messageId}
                data-active={active ? "true" : undefined}
                xstyle={[
                  styles.trigger,
                  focusRing.ring,
                  focusRing.ringInset,
                ]}
                onPointerEnter={(event) => {
                  if (event.pointerType !== "touch") {
                    setHoveredMessageId(item.messageId);
                  }
                }}
                onFocus={() => {
                  setRovingMessageId(item.messageId);
                  if (suppressNextFocusPreviewRef.current) {
                    suppressNextFocusPreviewRef.current = false;
                    return;
                  }
                  setFocusedMessageId(item.messageId);
                }}
                onClick={() => {
                  setActiveMessageId(item.messageId);
                  setPinnedMessageId((current) =>
                    current === item.messageId ? null : item.messageId,
                  );
                  setOrigin((current) => current ?? activeMessageId);
                  props.onNavigate(item);
                }}
                onKeyDown={(event) => handleTriggerKeyDown(event, index)}
              >
                <span
                  aria-hidden="true"
                  className={sx(
                    styles.tick,
                    displayed && styles.tickDisplayed,
                    active && !displayed && styles.tickActive,
                  )}
                  style={{ transform: `scaleX(${scale})` }}
                />
              </AuiButton>
            );
          })}
        </div>
      </div>

      <section
        ref={previewRef}
        id={previewId}
        data-testid="conversation-turn-preview"
        role="group"
        aria-labelledby={`${previewId}-title`}
        aria-hidden={!displayedItem}
        inert={!displayedItem}
        data-state={displayedItem ? "open" : "closed"}
        className={cx(
          UI_ELEVATION_CLASS.floating,
          sx(
            styles.preview,
            displayedItem ? styles.previewOpen : styles.previewClosed,
          ),
        )}
        style={{ top: previewTop ?? "50%" }}
      >
        {renderedItem ? (
          <div key={renderedItem.messageId} className={sx(styles.previewBody)}>
            <div className={sx(styles.previewMeta)}>
              <ModelIcon
                providerId={renderedItem.providerId}
                className={sx(styles.previewMetaIcon)}
              />
              <span>
                {props.hasEarlierMessages ? i18n.t("session:conversationTurnRail.conversationTurnRail") : i18n.t("session:conversationTurnRail.conversationTurnRail2")}{" "}
                {props.items.indexOf(renderedItem) + 1} {i18n.t("session:conversationTurnRail.conversationTurnRail3")}{props.items.length}
              </span>
              <span aria-hidden="true">·</span>
              <span className={sx(styles.previewMetaModel)}>
                {renderedItem.model}
              </span>
            </div>
            <div className={sx(styles.previewText)}>
              <h3 id={`${previewId}-title`} className={sx(styles.previewTitle)}>
                {renderedItem.promptPreview}
              </h3>
              <p className={sx(styles.previewResponse)}>
                {renderedItem.responsePreview}
              </p>
            </div>
            {restorePoints.some(point => point.turnId !== renderedItem.turnId) ? (
              <AuiButton size="sm" variant="quiet" onClick={() => {
                const point = restorePoints.find(item => item.messageIndex > renderedItem.messageIndex && item.turnId !== renderedItem.turnId)
                  ?? restorePoints.find(item => item.turnId !== renderedItem.turnId);
                if (!point) return;
                setHoveredMessageId(null);
                setPinnedMessageId(point.messageId);
                focusItem(props.items.indexOf(point));
                props.onNavigate(point);
              }}>{i18n.t("session:turnFiles.nextPoint")}</AuiButton>
            ) : null}
            <ConversationTurnActions
              key={renderedItem.messageId}
              taskId={props.taskId}
              messageId={renderedItem.messageId}
              state={renderedItem.state}
              variant="preview"
              onRollbackDialogOpenChange={(open) => {
                setActionDialogOpen(open);
                if (open) {
                  setPinnedMessageId(renderedItem.messageId);
                }
              }}
            />
            <div className={sx(styles.markActions)}>
              <AuiButton size="sm" variant="quiet" aria-pressed={marks.has(renderedItem.messageId)}
                onClick={() => setMarks((current) => {
                  const next = new Set(current);
                  if (!next.delete(renderedItem.messageId)) next.add(renderedItem.messageId);
                  return next;
                })}>
                {marks.has(renderedItem.messageId) ? i18n.t("composer:editing.unmark") : i18n.t("composer:editing.mark")}
              </AuiButton>
              {marks.size > 0 ? <AuiButton size="sm" variant="quiet" onClick={() => {
                const from = props.items.indexOf(renderedItem);
                const next = [...props.items.slice(from + 1), ...props.items.slice(0, from + 1)]
                  .find((item) => marks.has(item.messageId));
                if (!next) return;
                setOrigin((current) => current ?? activeMessageId);
                focusItem(props.items.indexOf(next));
                setHoveredMessageId(null);
                props.onNavigate(next);
              }}>{i18n.t("composer:editing.next")}</AuiButton> : null}
              {origin && itemByMessageId.has(origin) ? <AuiButton size="sm" variant="quiet" onClick={() => {
                const previous = itemByMessageId.get(origin);
                if (!previous) return;
                setOrigin(undefined);
                setHoveredMessageId(null);
                focusItem(props.items.indexOf(previous));
                props.onNavigate(previous);
              }}>{i18n.t("composer:editing.back")}</AuiButton> : null}
            </div>
            <p className={sx(styles.previewHint)}>
              {i18n.t("session:conversationTurnRail.conversationTurnRail4")}</p>
          </div>
        ) : null}
      </section>
    </aside>
  );
});

// Streaming rebuilds the action map even after the visible previews stop changing.
export const ConversationTurnRail = memo(TurnRail, (previous, next) =>
  previous.taskId === next.taskId &&
  previous.hasEarlierMessages === next.hasEarlierMessages &&
  previous.onNavigate === next.onNavigate &&
  previous.items.length === next.items.length &&
  previous.items.every((item, index) => {
    const other = next.items[index]!;
    return item.messageId === other.messageId &&
      item.turnId === other.turnId &&
      item.messageIndex === other.messageIndex &&
      item.providerId === other.providerId &&
      item.model === other.model &&
      item.promptPreview === other.promptPreview &&
      item.responsePreview === other.responsePreview &&
      shallow(item.state.fork, other.state.fork) &&
      shallow(item.state.rollback, other.state.rollback);
  }),
);
