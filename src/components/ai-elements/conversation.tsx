import { i18n, useTranslation } from "@/i18n";
import type {
  ComponentPropsWithoutRef,
  ForwardedRef,
  HTMLAttributes,
  MutableRefObject,
  ReactNode,
} from "react";
import {
  createContext,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ArrowDown, Download } from "lucide-react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";
import { cx, sx } from "@/components/aui/utils/stylex";
import { conversationStyles as styles } from "./conversation.styles";
import {
  correctAnchorScrollTop,
  DISCLOSURE_ANCHOR_HOLD_MS,
  findDisclosureTrigger,
  shouldFollowAfterDisclosureToggle,
} from "./conversation-scroll-anchor";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui";

interface ConversationContextValue {
  containerRef: React.RefObject<HTMLDivElement | null>;
  containerEl: HTMLDivElement | null;
  setContainerEl: (next: HTMLDivElement | null) => void;
  atBottom: boolean;
  stickToBottomRef: MutableRefObject<boolean>;
  userScrollIntentUntilRef: MutableRefObject<number>;
  setAtBottom: (next: boolean) => void;
  setStickToBottom: (next: boolean) => void;
  scrollToBottom: (args?: { behavior?: ScrollBehavior }) => void;
  setScrollToBottomOverride: (next: ScrollToBottomHandler | null) => void;
}

type ScrollToBottomArgs = { behavior?: ScrollBehavior };
type ScrollToBottomHandler = (args?: ScrollToBottomArgs) => void;

function toVirtualScrollBehavior(
  args?: ScrollToBottomArgs,
): "auto" | "smooth" | undefined {
  return args?.behavior === "smooth" ? "smooth" : "auto";
}

const ConversationContext = createContext<ConversationContextValue | null>(
  null,
);
const VIRTUAL_LIST_BOTTOM_GAP = 24;
const SCROLL_DEBUG_STORAGE_KEY = "stave:debug:conversation-scroll";
// Threshold must exceed the bottom gap so the padding zone is always considered
// "at bottom" — otherwise auto-scroll disengages while still in the gap area.
const AT_BOTTOM_THRESHOLD = Math.max(32, VIRTUAL_LIST_BOTTOM_GAP + 8);
// Zoom can leave up to two CSS pixels between rounded dimensions and the
// browser's clamped scroll offset.
const BOTTOM_ROUNDING_TOLERANCE_PX = 2;

function isConversationScrollDebugEnabled() {
  if (typeof window === "undefined") {
    return false;
  }
  try {
    return window.localStorage.getItem(SCROLL_DEBUG_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function debugConversationScroll(
  event: string,
  details: Record<string, unknown>,
) {
  if (!isConversationScrollDebugEnabled()) {
    return;
  }
  console.debug("[conversation-scroll]", event, details);
}

function getDistanceFromBottom(container: HTMLDivElement) {
  return container.scrollHeight - container.scrollTop - container.clientHeight;
}

function isMeasurableScrollContainer(container: HTMLDivElement) {
  return (
    container.isConnected &&
    container.clientHeight > 0 &&
    container.getClientRects().length > 0
  );
}

/**
 * For content that hosts its own document (an inline page frame): the scroll
 * container to observe visibility against, and a way to report that the
 * reader is scrolling. A wheel over a frame is delivered to the frame's
 * document, never to the container, so without this report the scroll it
 * chains to the conversation reads as layout and auto-follow snaps back.
 * Null outside a conversation.
 */
export function useConversationFrameHost(): {
  scrollContainer: HTMLDivElement | null;
  markUserScrollIntent: () => void;
} | null {
  const context = useContext(ConversationContext);
  const intentRef = context?.userScrollIntentUntilRef;
  const markUserScrollIntent = useCallback(() => {
    if (intentRef) intentRef.current = Date.now() + 1_500;
  }, [intentRef]);
  const hasContext = context !== null;
  const scrollContainer = context?.containerEl ?? null;
  return useMemo(
    () => (hasContext ? { scrollContainer, markUserScrollIntent } : null),
    [hasContext, markUserScrollIntent, scrollContainer],
  );
}

function useConversationContext() {
  const context = useContext(ConversationContext);
  if (!context) {
    throw new Error(
      "Conversation components must be used inside <Conversation />.",
    );
  }
  return context;
}

export function Conversation({
  className: extraClassName,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  // Use refs for scroll-tracking state to avoid context re-renders on every scroll event.
  // State is only used by consumers that need to reactively show/hide (e.g., scroll button).
  const atBottomRef = useRef(true);
  const stickToBottomRef = useRef(true);
  const userScrollIntentUntilRef = useRef(0);
  const [atBottom, setAtBottomState] = useState(true);
  const scrollToBottomOverrideRef = useRef<ScrollToBottomHandler | null>(null);
  const scrollToBottomFrameRef = useRef<number | null>(null);

  const setAtBottom = useCallback((next: boolean) => {
    atBottomRef.current = next;
    // Only trigger a re-render when the value actually changes (for scroll button visibility).
    setAtBottomState((prev) => (prev === next ? prev : next));
  }, []);

  const setStickToBottom = useCallback((next: boolean) => {
    stickToBottomRef.current = next;
    if (!next && scrollToBottomFrameRef.current !== null) {
      cancelAnimationFrame(scrollToBottomFrameRef.current);
      scrollToBottomFrameRef.current = null;
    }
  }, []);

  const scrollToBottom = useCallback((args?: ScrollToBottomArgs) => {
    stickToBottomRef.current = true;
    userScrollIntentUntilRef.current = 0;
    // Always scroll the container directly — this is the most reliable path
    // with customScrollParent. The override (Virtuoso scrollToIndex) is called
    // as a supplementary hint but container.scrollTo is the primary driver.
    const container = containerRef.current;
    const behavior = args?.behavior ?? "auto";
    debugConversationScroll("scroll-to-bottom", {
      behavior,
      hasContainer: Boolean(container),
      hasOverride: Boolean(scrollToBottomOverrideRef.current),
    });
    if (scrollToBottomOverrideRef.current) {
      scrollToBottomOverrideRef.current(args);
    }
    if (container) {
      // Use RAF to ensure the scroll happens after Virtuoso has processed
      // the scrollToIndex from the override (if any).
      if (scrollToBottomFrameRef.current !== null) {
        cancelAnimationFrame(scrollToBottomFrameRef.current);
      }
      scrollToBottomFrameRef.current = requestAnimationFrame(() => {
        scrollToBottomFrameRef.current = null;
        if (
          !stickToBottomRef.current ||
          containerRef.current !== container ||
          !container.isConnected
        ) {
          return;
        }
        container.scrollTo({ top: container.scrollHeight, behavior });
        debugConversationScroll("container-scroll-to-bottom", {
          behavior,
          distanceFromBottom: Math.round(getDistanceFromBottom(container)),
        });
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (scrollToBottomFrameRef.current !== null) {
        cancelAnimationFrame(scrollToBottomFrameRef.current);
        scrollToBottomFrameRef.current = null;
      }
    };
  }, []);

  const setScrollToBottomOverride = useCallback(
    (next: ScrollToBottomHandler | null) => {
      scrollToBottomOverrideRef.current = next;
    },
    [],
  );

  // Context value only depends on containerEl and atBottom (for scroll button).
  // Sticky intent is shared by the scroll container and virtual list without
  // causing context re-renders on every scroll event.
  const contextValue = useMemo(
    () => ({
      containerRef,
      containerEl,
      setContainerEl,
      atBottom,
      stickToBottomRef,
      userScrollIntentUntilRef,
      setAtBottom,
      setStickToBottom,
      scrollToBottom,
      setScrollToBottomOverride,
    }),
    [
      atBottom,
      containerEl,
      setAtBottom,
      setStickToBottom,
      scrollToBottom,
      setScrollToBottomOverride,
    ],
  );

  return (
    <ConversationContext.Provider value={contextValue}>
      <section
        className={cx(sx(styles.root), extraClassName)}
        {...props}
      />
    </ConversationContext.Provider>
  );
}

interface ScrollPositionChangeArgs {
  scrollTop: number;
  container: HTMLDivElement;
  atBottom: boolean;
  followingLatest: boolean;
}

type ScrollPositionChangeHandler = (args: ScrollPositionChangeArgs) => void;

export interface ConversationManualScrollIntentHandle {
  markManualScrollIntent: () => void;
}

interface ConversationContentProps extends HTMLAttributes<HTMLDivElement> {
  autoScrollKey?: string | number;
  autoScrollBehavior?: ScrollBehavior;
  scrollScopeKey?: string | number;
  forceScrollKey?: string | number;
  forceScrollScopeKey?: string | number;
  restoreScrollPosition?: boolean;
  withInnerLayout?: boolean;
  onScrollPositionChange?: ScrollPositionChangeHandler;
  manualScrollIntentRef?: MutableRefObject<ConversationManualScrollIntentHandle | null>;
}

export function ConversationContent(props: ConversationContentProps) {
  useTranslation();
  const {
    containerRef,
    setContainerEl,
    setAtBottom,
    stickToBottomRef,
    userScrollIntentUntilRef,
    setStickToBottom,
    scrollToBottom,
  } = useConversationContext();
  const {
    children,
    autoScrollKey,
    autoScrollBehavior,
    scrollScopeKey,
    forceScrollKey,
    forceScrollScopeKey,
    restoreScrollPosition = false,
    withInnerLayout = true,
    onScrollPositionChange,
    manualScrollIntentRef,
    className,
    ...rest
  } = props;
  const manualScrollIntentHandle = useMemo(
    () => ({
      markManualScrollIntent() {
        userScrollIntentUntilRef.current = 0;
        setStickToBottom(false);
      },
    }),
    [setStickToBottom, userScrollIntentUntilRef],
  );
  const lastReportedScrollRef = useRef<{
    scope?: string | number;
    scrollTop: number;
    atBottom: boolean;
    followingLatest: boolean;
  }>({
    scope: undefined,
    scrollTop: Number.NaN,
    atBottom: true,
    followingLatest: true,
  });
  const scrollThrottleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollReportFrameRef = useRef<number | null>(null);
  const pendingScrollReportRef = useRef<{
    scope?: string | number;
    handler: ScrollPositionChangeHandler;
    args: Omit<ScrollPositionChangeArgs, "followingLatest">;
  } | null>(null);
  const emitScrollPositionChange = useCallback(
    (
      report: {
        scope?: string | number;
        handler: ScrollPositionChangeHandler;
        args: Omit<ScrollPositionChangeArgs, "followingLatest">;
      },
      force = false,
    ) => {
      const currentArgs = force
        ? {
            ...report.args,
            scrollTop: report.args.container.scrollTop,
            atBottom:
              getDistanceFromBottom(report.args.container) <
              AT_BOTTOM_THRESHOLD,
          }
        : report.args;
      const previous = lastReportedScrollRef.current;
      const followingLatest = stickToBottomRef.current;
      if (
        !force &&
        report.scope === previous.scope &&
        currentArgs.scrollTop === previous.scrollTop &&
        currentArgs.atBottom === previous.atBottom &&
        followingLatest === previous.followingLatest
      ) {
        return;
      }
      lastReportedScrollRef.current = {
        scope: report.scope,
        scrollTop: currentArgs.scrollTop,
        atBottom: currentArgs.atBottom,
        followingLatest,
      };
      report.handler({ ...currentArgs, followingLatest });
    },
    [stickToBottomRef],
  );
  const flushPendingScrollReport = useCallback(
    (clear = true) => {
      const pending = pendingScrollReportRef.current;
      if (clear) {
        pendingScrollReportRef.current = null;
      }
      if (pending && isMeasurableScrollContainer(pending.args.container)) {
        // Virtuoso can replace the visible rows without changing scrollTop.
        // Re-run the handler against the current DOM so the trailing capture
        // records the settled message anchor rather than a recycled row.
        emitScrollPositionChange(pending, true);
      }
    },
    [emitScrollPositionChange],
  );
  const lastAutoScrollScopeRef = useRef<{
    initialized: boolean;
    scope?: string | number;
  }>({
    initialized: false,
    scope: scrollScopeKey,
  });
  const lastForceScrollRequestRef = useRef<{
    scope?: string | number;
    key?: string | number;
  }>({
    scope: forceScrollScopeKey,
    key: forceScrollKey,
  });
  const lastScrollTopRef = useRef(0);
  const scrollbarPointerRef = useRef<{
    id: number;
    releaseFrame?: number;
  } | null>(null);
  const markUserScrollIntent = () => {
    lastScrollTopRef.current = containerRef.current?.scrollTop ?? 0;
    userScrollIntentUntilRef.current = Date.now() + 1_500;
  };
  const disclosureAnchorFrameRef = useRef<number | null>(null);
  const cancelDisclosureAnchorHold = useCallback(() => {
    if (disclosureAnchorFrameRef.current !== null) {
      cancelAnimationFrame(disclosureAnchorFrameRef.current);
      disclosureAnchorFrameRef.current = null;
    }
  }, []);
  useEffect(() => cancelDisclosureAnchorHold, [cancelDisclosureAnchorHold]);
  // Runs in the capture phase, before the trigger's own handler toggles it,
  // so the trigger's position is read while the panel is still unchanged.
  const anchorDisclosureToggle = (target: EventTarget | null) => {
    const container = containerRef.current;
    const trigger = container ? findDisclosureTrigger(target, container) : null;
    if (!container || !trigger) {
      return;
    }
    cancelDisclosureAnchorHold();
    const anchorTopBefore = trigger.getBoundingClientRect().top;
    const wasAtBottom = getDistanceFromBottom(container) < AT_BOTTOM_THRESHOLD;
    const scrollIntentBefore = userScrollIntentUntilRef.current;
    const startedAt = performance.now();
    // Growth below the trigger is the reader's doing, not new output.
    setStickToBottom(false);
    const settle = () => {
      disclosureAnchorFrameRef.current = null;
      const atBottomNow = getDistanceFromBottom(container) < AT_BOTTOM_THRESHOLD;
      const follow = shouldFollowAfterDisclosureToggle({
        wasAtBottom,
        atBottomNow,
        expandedNow: trigger.getAttribute("aria-expanded") === "true",
      });
      setAtBottom(atBottomNow);
      if (follow) {
        if (atBottomNow) setStickToBottom(true);
        else scrollToBottom({ behavior: "auto" });
      }
    };
    const hold = () => {
      if (!trigger.isConnected || !container.isConnected) {
        disclosureAnchorFrameRef.current = null;
        return;
      }
      // The reader scrolled during the hold: their position wins.
      if (userScrollIntentUntilRef.current !== scrollIntentBefore) {
        disclosureAnchorFrameRef.current = null;
        return;
      }
      const nextScrollTop = correctAnchorScrollTop({
        scrollTop: container.scrollTop,
        anchorTopBefore,
        anchorTopNow: trigger.getBoundingClientRect().top,
        maxScrollTop: container.scrollHeight - container.clientHeight,
      });
      if (nextScrollTop !== container.scrollTop) {
        container.scrollTop = nextScrollTop;
      }
      if (performance.now() - startedAt < DISCLOSURE_ANCHOR_HOLD_MS) {
        disclosureAnchorFrameRef.current = requestAnimationFrame(hold);
      } else {
        settle();
      }
    };
    disclosureAnchorFrameRef.current = requestAnimationFrame(hold);
  };
  useEffect(() => {
    if (!manualScrollIntentRef) {
      return;
    }
    manualScrollIntentRef.current = manualScrollIntentHandle;
    return () => {
      if (manualScrollIntentRef.current === manualScrollIntentHandle) {
        manualScrollIntentRef.current = null;
      }
    };
  }, [manualScrollIntentHandle, manualScrollIntentRef]);
  useEffect(() => {
    const previous = lastAutoScrollScopeRef.current;
    const scopeChanged =
      !previous.initialized || previous.scope !== scrollScopeKey;
    lastAutoScrollScopeRef.current = {
      initialized: true,
      scope: scrollScopeKey,
    };
    if (scopeChanged) {
      if (restoreScrollPosition) {
        setStickToBottom(false);
        return;
      }
      // Reset auto-scroll intent for the new scope so subsequent content
      // updates (streaming) keep pinning to the bottom.
      setStickToBottom(true);
      // Flush the container toward the bottom immediately so the user
      // doesn't see the stale scroll position from the previous scope
      // while Virtuoso finishes its initial item measurement.
      scrollToBottom({ behavior: "auto" });
      return;
    }
    if (stickToBottomRef.current) {
      scrollToBottom({ behavior: autoScrollBehavior ?? "auto" });
    }
  }, [
    autoScrollBehavior,
    autoScrollKey,
    restoreScrollPosition,
    scrollScopeKey,
    setStickToBottom,
    stickToBottomRef,
    scrollToBottom,
  ]);

  useEffect(() => {
    const previous = lastForceScrollRequestRef.current;
    const scopeChanged = previous.scope !== forceScrollScopeKey;
    const shouldForceScroll =
      !scopeChanged &&
      forceScrollKey != null &&
      forceScrollKey !== previous.key;
    lastForceScrollRequestRef.current = {
      scope: forceScrollScopeKey,
      key: forceScrollKey,
    };
    if (scopeChanged) {
      // Align with the auto-scroll effect — assume bottom intent for a new scope.
      setStickToBottom(true);
    }
    if (!shouldForceScroll) {
      return;
    }
    // Re-enable auto-scroll so subsequent content updates (streaming) keep
    // following the bottom after this forced scroll.
    setStickToBottom(true);
    const behavior = autoScrollBehavior ?? "auto";
    const rafId = requestAnimationFrame(() => {
      scrollToBottom({ behavior });
    });
    return () => {
      cancelAnimationFrame(rafId);
    };
  }, [
    autoScrollBehavior,
    forceScrollKey,
    forceScrollScopeKey,
    scrollToBottom,
    setStickToBottom,
  ]);

  useEffect(() => {
    const clearScrollbarPointer = () => {
      const releaseFrame = scrollbarPointerRef.current?.releaseFrame;
      if (releaseFrame !== undefined) cancelAnimationFrame(releaseFrame);
      scrollbarPointerRef.current = null;
    };
    const releaseScrollbarPointer = (event: PointerEvent) => {
      const pointer = scrollbarPointerRef.current;
      if (!pointer || pointer.id !== event.pointerId) return;
      if (event.type === "pointercancel") {
        clearScrollbarPointer();
      } else if (pointer.releaseFrame === undefined) {
        // The browser can deliver the final thumb scroll after pointerup.
        pointer.releaseFrame = requestAnimationFrame(() => {
          if (scrollbarPointerRef.current === pointer) {
            scrollbarPointerRef.current = null;
          }
        });
      }
    };
    const flushBeforeNavigation = () => {
      if (pendingScrollReportRef.current) {
        // Pointer and keyboard navigation can hide the active Dockview pane
        // before the trailing timer runs. Capture its settled virtual rows at
        // the interaction boundary while their geometry is still measurable.
        flushPendingScrollReport();
      }
    };
    document.addEventListener("pointerdown", flushBeforeNavigation, true);
    document.addEventListener("keydown", flushBeforeNavigation, true);
    window.addEventListener("pointerup", releaseScrollbarPointer, true);
    window.addEventListener("pointercancel", releaseScrollbarPointer, true);
    window.addEventListener("blur", clearScrollbarPointer);

    return () => {
      document.removeEventListener("pointerdown", flushBeforeNavigation, true);
      document.removeEventListener("keydown", flushBeforeNavigation, true);
      window.removeEventListener("pointerup", releaseScrollbarPointer, true);
      window.removeEventListener("pointercancel", releaseScrollbarPointer, true);
      window.removeEventListener("blur", clearScrollbarPointer);
      clearScrollbarPointer();
      if (scrollThrottleRef.current !== null) {
        clearTimeout(scrollThrottleRef.current);
        scrollThrottleRef.current = null;
      }
      if (scrollReportFrameRef.current !== null) {
        cancelAnimationFrame(scrollReportFrameRef.current);
        scrollReportFrameRef.current = null;
      }
      // A large wheel gesture can emit several scroll events before a fast
      // task switch. Preserve the latest geometry while the old pane is still
      // measurable, but never write from an already detached or hidden pane.
      flushPendingScrollReport();
    };
  }, [flushPendingScrollReport, scrollScopeKey]);

  return (
    <div
      ref={(node) => {
        containerRef.current = node;
        setContainerEl(node);
      }}
      className={cx(sx(styles.scroller), className)}
      {...rest}
      onClickCapture={(event) => anchorDisclosureToggle(event.target)}
      onWheelCapture={markUserScrollIntent}
      onTouchStartCapture={markUserScrollIntent}
      onPointerDownCapture={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        const scrollbarHit =
          event.pointerType === "mouse" &&
          event.button === 0 &&
          event.target === event.currentTarget &&
          event.clientX >= bounds.right - 18;
        if (scrollbarHit) {
          // Stop pending anchor correction before it can undo the thumb movement.
          cancelDisclosureAnchorHold();
          scrollbarPointerRef.current = { id: event.pointerId };
          lastScrollTopRef.current = event.currentTarget.scrollTop;
        } else if (event.pointerType === "touch") {
          markUserScrollIntent();
        }
      }}
      onKeyDownCapture={(event) => {
        if (
          [
            "ArrowDown",
            "ArrowUp",
            "End",
            "Home",
            "PageDown",
            "PageUp",
            " ",
          ].includes(event.key)
        ) {
          markUserScrollIntent();
        }
      }}
      onScroll={(event) => {
        const target = event.currentTarget;
        if (!isMeasurableScrollContainer(target)) return;
        const scrollTop = target.scrollTop;
        const movedUp = scrollTop < lastScrollTopRef.current;
        lastScrollTopRef.current = scrollTop;
        const distance = getDistanceFromBottom(target);
        const hasUserScrollIntent =
          scrollbarPointerRef.current !== null ||
          Date.now() <= userScrollIntentUntilRef.current;
        const nextAtBottom = distance < AT_BOTTOM_THRESHOLD;
        setAtBottom(nextAtBottom);
        // A layout or anchor restore can report the same geometry as a user
        // bringing the conversation to the bottom. Preserve its current intent.
        if (hasUserScrollIntent) {
          const reachedBottom = distance <= BOTTOM_ROUNDING_TOLERANCE_PX && !movedUp;
          if (reachedBottom) userScrollIntentUntilRef.current = 0;
          setStickToBottom(reachedBottom);
        }
        if (onScrollPositionChange) {
          const report = {
            scope: scrollScopeKey,
            handler: onScrollPositionChange,
            args: {
              scrollTop,
              container: target,
              atBottom: nextAtBottom,
            },
          };
          pendingScrollReportRef.current = report;
          if (scrollThrottleRef.current === null) {
            // Capture the leading position while the pane is still visible.
            // A trailing-only debounce can run after a fast pane switch, when
            // every message has zero-sized geometry and no anchor is available.
            emitScrollPositionChange(report);
            scrollThrottleRef.current = setTimeout(() => {
              scrollThrottleRef.current = null;
              flushPendingScrollReport();
            }, 100);
          } else {
            // Keep the 100 ms trailing capture for a fully settled wheel
            // gesture, but also commit the latest visible geometry once per
            // frame so an immediate task switch cannot retain an intermediate
            // anchor from the gesture's first scroll event.
            if (scrollReportFrameRef.current === null) {
              scrollReportFrameRef.current = requestAnimationFrame(() => {
                scrollReportFrameRef.current = null;
                flushPendingScrollReport(false);
              });
            }
          }
        }
      }}
    >
      {withInnerLayout ? (
        <div className={sx(styles.innerLayout)}>
          {children}
        </div>
      ) : (
        children
      )}
    </div>
  );
}

interface ConversationVirtualListProps<T> {
  data: T[];
  itemContent: (index: number, item: T) => ReactNode;
  itemKey?: (index: number, item: T) => string | number;
  listKey?: string | number;
  forceScrollKey?: string | number;
  forceScrollScopeKey?: string | number;
  restoreKey?: string | number;
  restoreItemIndex?: number;
  restoreItemId?: string;
  restoreItemOffset?: number;
  onReadingLayoutChange?: (container: HTMLDivElement) => void;
  listRef?: MutableRefObject<VirtuosoHandle | null>;
}

export function ConversationVirtualList<T>(
  props: ConversationVirtualListProps<T>,
) {
  useTranslation();
  const {
    containerEl,
    setAtBottom,
    setScrollToBottomOverride,
    stickToBottomRef,
  } = useConversationContext();
  const virtuosoRef = useRef<VirtuosoHandle | null>(null);
  // Guard flag: while restoring to bottom, suppress Virtuoso's transient
  // "not-at-bottom" reports that would disable following prematurely.
  const isRestoringRef = useRef(false);
  const lastForceScrollRequestRef = useRef<{
    scope?: string | number;
    key?: string | number;
  }>({
    scope: props.forceScrollScopeKey,
    key: props.forceScrollKey,
  });
  const lastListScopeRef = useRef<{
    initialized: boolean;
    scope?: string | number;
  }>({
    initialized: false,
    scope: props.listKey,
  });
  const firstItem = props.data[0];
  const firstItemKey = firstItem === undefined ? undefined : props.itemKey?.(0, firstItem);
  const lastRestoreRequestRef = useRef<{
    initialized: boolean;
    key?: string | number;
    firstItemKey?: string | number;
    itemCount?: number;
    container?: HTMLDivElement | null;
  }>({
    initialized: false,
    key: props.restoreKey,
  });
  const lastContainerSizeRef = useRef<{
    width: number;
    height: number;
  } | null>(null);
  const resizeFrameRef = useRef<number | null>(null);
  const listHeightFrameRef = useRef<number | null>(null);
  const bottomOverrideFrameRef = useRef<number | null>(null);
  const [containerResizeTick, setContainerResizeTick] = useState(0);
  const lastIndex = props.data.length - 1;

  // Stable component references prevent Virtuoso remounts.
  const components = useMemo(() => {
    return {
      List: forwardRef(function ConversationListContainer(
        listProps: ComponentPropsWithoutRef<"div">,
        ref: ForwardedRef<HTMLDivElement>,
      ) {
  useTranslation();
        const { className, ...rest } = listProps;
        return (
          <div
            ref={ref}
            className={cx(sx(styles.listContainer), className)}
            {...rest}
          />
        );
      }),
      Item: function ConversationListItem(
        itemProps: ComponentPropsWithoutRef<"div">,
      ) {
  useTranslation();
        const { className, ...rest } = itemProps;
        return <div className={cx(sx(styles.listItem), className)} {...rest} />;
      },
    };
  }, []);

  useEffect(() => {
    setScrollToBottomOverride(() => (args?: ScrollToBottomArgs) => {
      if (lastIndex < 0) {
        return;
      }
      stickToBottomRef.current = true;
      virtuosoRef.current?.scrollToIndex({
        index: lastIndex,
        align: "end",
        behavior: toVirtualScrollBehavior(args),
      });
      // Single follow-up scroll to ensure the container is fully at bottom.
      // The previous double-RAF pattern fought with Virtuoso's internal scroll.
      if (containerEl) {
        const behavior = args?.behavior ?? "auto";
        if (bottomOverrideFrameRef.current !== null) {
          cancelAnimationFrame(bottomOverrideFrameRef.current);
        }
        bottomOverrideFrameRef.current = requestAnimationFrame(() => {
          bottomOverrideFrameRef.current = null;
          if (stickToBottomRef.current && containerEl.isConnected) {
            containerEl.scrollTo({ top: containerEl.scrollHeight, behavior });
          }
        });
      }
    });
    return () => {
      if (bottomOverrideFrameRef.current !== null) {
        cancelAnimationFrame(bottomOverrideFrameRef.current);
        bottomOverrideFrameRef.current = null;
      }
      setScrollToBottomOverride(null);
    };
  }, [containerEl, lastIndex, setScrollToBottomOverride]);

  useEffect(() => {
    if (!containerEl) {
      lastContainerSizeRef.current = null;
      return;
    }

    lastContainerSizeRef.current = {
      width: containerEl.clientWidth,
      height: containerEl.clientHeight,
    };
    if (typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(() => {
      const previousSize = lastContainerSizeRef.current;
      const nextSize = {
        width: containerEl.clientWidth,
        height: containerEl.clientHeight,
      };
      lastContainerSizeRef.current = nextSize;
      const sizeChanged =
        previousSize !== null &&
        (previousSize.width !== nextSize.width ||
          previousSize.height !== nextSize.height);
      if (
        !previousSize ||
        !sizeChanged ||
        nextSize.width <= 0 ||
        nextSize.height <= 0 ||
        lastIndex < 0 ||
        !stickToBottomRef.current
      ) {
        return;
      }

      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current);
      }
      resizeFrameRef.current = requestAnimationFrame(() => {
        resizeFrameRef.current = null;
        if (
          containerEl.isConnected &&
          containerEl.clientWidth > 0 &&
          containerEl.clientHeight > 0 &&
          stickToBottomRef.current
        ) {
          setContainerResizeTick((current) => current + 1);
        }
      });
    });
    observer.observe(containerEl);

    return () => {
      observer.disconnect();
      if (resizeFrameRef.current !== null) {
        cancelAnimationFrame(resizeFrameRef.current);
        resizeFrameRef.current = null;
      }
    };
  }, [containerEl, lastIndex, stickToBottomRef]);

  const { onReadingLayoutChange } = props;
  const handleTotalListHeightChanged = useCallback(() => {
    if (containerEl && !stickToBottomRef.current) {
      if (isMeasurableScrollContainer(containerEl)) onReadingLayoutChange?.(containerEl);
      return;
    }
    if (
      !containerEl ||
      lastIndex < 0 ||
      getDistanceFromBottom(containerEl) <= AT_BOTTOM_THRESHOLD
    ) {
      return;
    }
    if (listHeightFrameRef.current !== null) {
      cancelAnimationFrame(listHeightFrameRef.current);
    }
    listHeightFrameRef.current = requestAnimationFrame(() => {
      listHeightFrameRef.current = null;
      if (stickToBottomRef.current) {
        setContainerResizeTick((current) => current + 1);
      }
    });
  }, [containerEl, lastIndex, onReadingLayoutChange, stickToBottomRef]);

  useEffect(() => {
    return () => {
      if (listHeightFrameRef.current !== null) {
        cancelAnimationFrame(listHeightFrameRef.current);
        listHeightFrameRef.current = null;
      }
    };
  }, []);

  // Restore scroll position on task switch or data changes.
  // Reads sticky intent from the shared ref so user scrolling does not add an
  // effect dependency, while layout changes can still request a fresh restore.
  useEffect(() => {
    if (!virtuosoRef.current) {
      return;
    }

    const rafIds: number[] = [];
    const cancelScheduledFrames = () => {
      rafIds.forEach((id) => cancelAnimationFrame(id));
      isRestoringRef.current = false;
    };

    const MAX_SYNC_ATTEMPTS = 4;

    const scheduleContainerBottomSync = (reason: string) => {
      if (!containerEl) {
        isRestoringRef.current = false;
        return;
      }

      const finishRestore = () => {
        isRestoringRef.current = false;
        // Re-assert stickToBottom after the sync completes — Virtuoso may
        // have fired atBottomStateChange(false) during the scroll.
        const finalDistance = getDistanceFromBottom(containerEl);
        if (finalDistance <= AT_BOTTOM_THRESHOLD) {
          stickToBottomRef.current = true;
          setAtBottom(true);
        }
        debugConversationScroll("container-bottom-sync-done", {
          reason,
          finalDistance: Math.round(finalDistance),
          stickToBottom: stickToBottomRef.current,
        });
      };

      const runSync = (attempt: number) => {
        containerEl.scrollTo({
          top: containerEl.scrollHeight,
          behavior: "auto",
        });
        const distanceFromBottom = Math.round(
          getDistanceFromBottom(containerEl),
        );
        debugConversationScroll("container-bottom-sync", {
          reason,
          attempt,
          distanceFromBottom,
        });
        if (attempt >= MAX_SYNC_ATTEMPTS) {
          finishRestore();
          return;
        }
        rafIds.push(
          requestAnimationFrame(() => {
            if (!stickToBottomRef.current) {
              stopForScrollIntent();
            } else if (getDistanceFromBottom(containerEl) > AT_BOTTOM_THRESHOLD) {
              runSync(attempt + 1);
            } else {
              finishRestore();
            }
          }),
        );
      };

      // A wheel, key or scrollbar gesture, or an explicit jump such as the
      // turn rail's, turns following off between frames. The sync must not
      // pull the transcript back down after that.
      const stopForScrollIntent = () => {
        isRestoringRef.current = false;
        debugConversationScroll("container-bottom-sync-stopped", { reason });
      };

      rafIds.push(
        requestAnimationFrame(() => {
          if (stickToBottomRef.current) {
            runSync(1);
          } else {
            stopForScrollIntent();
          }
        }),
      );
    };

    const restoreToBottom = (reason: string) => {
      if (lastIndex < 0) {
        return;
      }
      // Enable stickToBottom so the list keeps pinning new content.
      stickToBottomRef.current = true;
      isRestoringRef.current = true;
      virtuosoRef.current?.scrollToIndex({
        index: lastIndex,
        align: "end",
        behavior: "auto",
      });
      debugConversationScroll("restore-to-bottom", {
        reason,
        listKey: props.listKey ?? null,
        forceScrollScopeKey: props.forceScrollScopeKey ?? null,
        lastIndex,
      });
      scheduleContainerBottomSync(reason);
    };

    const restoreToSavedAnchor = (index: number, offset: number) => {
      stickToBottomRef.current = false;
      setAtBottom(false);
      virtuosoRef.current?.scrollToIndex({
        index,
        align: "start",
        offset,
        behavior: "auto",
      });
    };

    const refineSavedAnchorPosition = (messageId: string, offset: number) => {
      if (!containerEl) {
        return "missing" as const;
      }
      const anchorNode = containerEl.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(messageId)}"]`,
      );
      if (!anchorNode) {
        return "missing" as const;
      }
      const containerTop = containerEl.getBoundingClientRect().top;
      const currentOffset =
        anchorNode.getBoundingClientRect().top - containerTop;
      const delta = Math.round(currentOffset + offset);
      if (Math.abs(delta) <= 1) {
        return "settled" as const;
      }
      containerEl.scrollBy({
        top: delta,
        behavior: "auto",
      });
      return "adjusted" as const;
    };

    const previousForceScroll = lastForceScrollRequestRef.current;
    const forceScrollScopeChanged =
      previousForceScroll.scope !== props.forceScrollScopeKey;
    const shouldForceRestoreBottom =
      !forceScrollScopeChanged &&
      props.forceScrollKey != null &&
      props.forceScrollKey !== previousForceScroll.key;
    lastForceScrollRequestRef.current = {
      scope: props.forceScrollScopeKey,
      key: props.forceScrollKey,
    };

    const previousListScope = lastListScopeRef.current;
    const listScopeChanged =
      !previousListScope.initialized ||
      previousListScope.scope !== props.listKey;
    lastListScopeRef.current = {
      initialized: true,
      scope: props.listKey,
    };

    const previousRestoreRequest = lastRestoreRequestRef.current;
    const restoreRequested =
      !previousRestoreRequest.initialized ||
      previousRestoreRequest.key !== props.restoreKey;
    const listWindowChanged =
      previousRestoreRequest.firstItemKey !== firstItemKey ||
      previousRestoreRequest.itemCount !== props.data.length ||
      previousRestoreRequest.container !== containerEl;
    lastRestoreRequestRef.current = {
      initialized: true,
      key: props.restoreKey,
      firstItemKey,
      itemCount: props.data.length,
      container: containerEl,
    };

    if (shouldForceRestoreBottom) {
      // Re-enable stickToBottom so the list keeps pinning new
      // content after this forced restore (e.g. during streaming).
      stickToBottomRef.current = true;
      restoreToBottom("force-scroll-key");
      return cancelScheduledFrames;
    }
    if (!restoreRequested && !listScopeChanged && stickToBottomRef.current) {
      restoreToBottom("list-update-while-sticky");
      return cancelScheduledFrames;
    }

    // Scroll reports save new offsets while the reader moves through a
    // message. Replaying them on an ordinary render can undo that movement,
    // including the finer row offset a trace restores after folding.
    if (!restoreRequested && !listScopeChanged && !listWindowChanged) return;

    const savedIndex = props.restoreItemIndex;
    if (
      savedIndex == null ||
      savedIndex < 0 ||
      savedIndex >= props.data.length
    ) {
      if (listScopeChanged) {
        // On scope change Virtuoso remounts and uses initialTopMostItemIndex
        // to start near the bottom. The container's scrollTop is stale from
        // the previous scope — flush it immediately so Virtuoso's initial
        // layout doesn't inherit the wrong position.
        stickToBottomRef.current = true;
        if (containerEl) {
          containerEl.scrollTop = containerEl.scrollHeight;
        }
        // Defer a precise restoreToBottom so Virtuoso finishes its initial
        // item measurement before we issue scroll commands — otherwise we
        // race against its layout pipeline and end up with a stale
        // scrollHeight.
        const timerId = window.setTimeout(() => {
          if (stickToBottomRef.current) restoreToBottom("list-scope-change");
        }, 60);
        return () => {
          window.clearTimeout(timerId);
          cancelScheduledFrames();
        };
      }
      restoreToBottom("fallback-no-anchor");
      return cancelScheduledFrames;
    }

    const savedOffset = props.restoreItemOffset ?? 0;
    const savedMessageId = props.restoreItemId;
    debugConversationScroll("restore-to-anchor", {
      listKey: props.listKey ?? null,
      restoreKey: props.restoreKey ?? null,
      savedIndex,
      savedMessageId: savedMessageId ?? null,
      savedOffset,
    });
    restoreToSavedAnchor(savedIndex, savedOffset);
    if (!savedMessageId) {
      return cancelScheduledFrames;
    }
    let attempts = 0;
    let settledFrames = 0;
    const maxAttempts = 4;
    const runPreciseRestore = () => {
      attempts += 1;
      const result = refineSavedAnchorPosition(savedMessageId, savedOffset);
      if (result === "missing") {
        settledFrames = 0;
        restoreToSavedAnchor(savedIndex, savedOffset);
      } else if (result === "adjusted") {
        settledFrames = 0;
      } else {
        settledFrames += 1;
      }
      // Virtuoso can remeasure once after the first apparently settled frame.
      // Require two consecutive stable frames, while still capping the retry
      // window so restoration cannot keep fighting later user input.
      if (attempts < maxAttempts && settledFrames < 2) {
        rafIds.push(requestAnimationFrame(runPreciseRestore));
      }
    };
    rafIds.push(requestAnimationFrame(runPreciseRestore));
    return cancelScheduledFrames;
  }, [
    containerEl,
    containerResizeTick,
    firstItemKey,
    lastIndex,
    props.data.length,
    props.forceScrollKey,
    props.forceScrollScopeKey,
    props.listKey,
    props.restoreKey,
    props.restoreItemId,
    props.restoreItemIndex,
    props.restoreItemOffset,
    // stickToBottom intentionally NOT in deps — read from ref to avoid
    // re-running this effect on every scroll near the bottom threshold.
  ]);

  // Virtuoso reports physical geometry here; sticky intent is owned by the
  // scroll container so remeasurement cannot masquerade as a user scroll.
  const handleAtBottomChange = useCallback(
    (isAtBottom: boolean) => {
      if (!isAtBottom && isRestoringRef.current) {
        debugConversationScroll("suppress-not-at-bottom", {
          isRestoring: true,
        });
        return;
      }
      setAtBottom(isAtBottom);
    },
    [setAtBottom],
  );

  return (
    <Virtuoso
      key={props.listKey}
      ref={(node) => {
        virtuosoRef.current = node;
        if (props.listRef) {
          props.listRef.current = node;
        }
      }}
      data={props.data}
      initialTopMostItemIndex={lastIndex >= 0 ? lastIndex : 0}
      customScrollParent={containerEl ?? undefined}
      style={{ height: "100%" }}
      // Render items beyond the visible viewport to prevent the height-estimation
      // feedback loop that causes scroll flickering. Without overscan, items at
      // the viewport edge are aggressively mounted/unmounted — when the measured
      // height differs from the estimate, the scroll position shifts, pushing the
      // item out of view, which unmounts it (reverting to the estimate) and shifts
      // back, creating an infinite flicker cycle.
      increaseViewportBy={{ top: 400, bottom: 400 }}
      defaultItemHeight={120}
      atBottomThreshold={AT_BOTTOM_THRESHOLD}
      atBottomStateChange={handleAtBottomChange}
      totalListHeightChanged={handleTotalListHeightChanged}
      // The resize and list effects above own following. A callback here
      // still lets Virtuoso jump to the end on viewport changes before the
      // scroll event can release the reader from the bottom.
      followOutput={false}
      computeItemKey={props.itemKey}
      components={components}
      itemContent={props.itemContent}
    />
  );
}

/**
 * The transcript's column for rows drawn after `ConversationVirtualList`.
 * The list pads its own items; anything after it needs this to line up.
 * Pass `flush` when the content already sits inside the inner layout.
 */
export function ConversationColumn(props: {
  children: ReactNode;
  flush?: boolean;
}) {
  useTranslation();
  if (props.flush) {
    return <>{props.children}</>;
  }
  return <div className={sx(styles.column)}>{props.children}</div>;
}

export function ConversationEmptyState(args: {
  title: string;
  description: string;
  icon?: ReactNode;
  className?: string;
}) {
  useTranslation();
  return (
    <div className={cx(sx(styles.emptyState), args.className)}>
      {args.icon ? (
        <div className={sx(styles.emptyIcon)}>{args.icon}</div>
      ) : null}
      <p className={sx(styles.emptyTitle)}>{args.title}</p>
      <p className={sx(styles.emptyDescription)}>{args.description}</p>
    </div>
  );
}

interface ConversationScrollButtonProps
  extends HTMLAttributes<HTMLButtonElement> {
  tooltip?: string;
  /**
   * What waits below, such as "Needs approval · 2 queued". With a label the
   * button widens into a labeled pill; pass a matching `aria-label` with it.
   */
  label?: string | null;
}

/** Whether the reader is scrolled away from the latest message. */
export function useConversationScrolledAway(): boolean {
  return !useConversationContext().atBottom;
}

export function ConversationScrollButton(props: ConversationScrollButtonProps) {
  useTranslation();
  const { atBottom, scrollToBottom } = useConversationContext();
  if (atBottom) {
    return null;
  }

  const { tooltip, className, label, ...buttonProps } = props;
  const labeled = Boolean(label);
  const button = (
    <Button
      size="sm"
      iconOnly={!labeled}
      variant="floating"
      // `xstyle`, not `className`: placement composes into AUI's own
      // `stylex.props` call, so the square/radius/elevation the `floating`
      // weight resolves cannot be beaten by emission order.
      xstyle={styles.floatingButton}
      className={className}
      onClick={() => {
        scrollToBottom({ behavior: "smooth" });
      }}
      aria-label={i18n.t("composer:conversation.ariaLabel")}
      type="button"
      {...buttonProps}
    >
      <ArrowDown />
      {labeled ? label : null}
    </Button>
  );

  // The labeled pill already says what it does; a tooltip would repeat it.
  if (labeled) {
    return button;
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={button}></TooltipTrigger>
        <TooltipContent side="top">
          {tooltip || i18n.t("composer:conversation.ariaLabel")}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

export interface ConversationMarkdownMessage {
  role: string;
  content: string;
}

export function messagesToMarkdown(
  messages: ConversationMarkdownMessage[],
  formatMessage?: (
    message: ConversationMarkdownMessage,
    index: number,
  ) => string,
) {
  return messages
    .map((message, index) => {
      if (formatMessage) {
        return formatMessage(message, index);
      }
      return `## ${message.role}\n\n${message.content}`.trim();
    })
    .join("\n\n");
}

interface ConversationDownloadProps
  extends Omit<React.ComponentProps<typeof Button>, "onClick"> {
  messages: ConversationMarkdownMessage[];
  filename?: string;
  formatMessage?: (
    message: ConversationMarkdownMessage,
    index: number,
  ) => string;
  tooltip?: string;
}

export function ConversationDownload(args: ConversationDownloadProps) {
  useTranslation();
  const {
    messages,
    filename = `conversation-${new Date().toISOString().slice(0, 10)}.md`,
    formatMessage,
    className,
    tooltip,
    ...props
  } = args;
  const disabled = messages.length === 0;
  const button = (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className={cx(sx(styles.floatingButton), className)}
      disabled={disabled}
      aria-label={i18n.t("composer:conversation.download")}
      onClick={() => {
        const markdown = messagesToMarkdown(messages, formatMessage);
        const blob = new Blob([markdown], {
          type: "text/markdown;charset=utf-8",
        });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = filename;
        anchor.click();
        URL.revokeObjectURL(url);
      }}
      {...props}
    >
      <Download />
    </Button>
  );

  if (!tooltip) {
    return button;
  }

  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger render={button}></TooltipTrigger>
        <TooltipContent side="top">{tooltip}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
