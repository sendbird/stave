import { useCallback, useState } from "react";
import { createRoot } from "react-dom/client";
import { applyAppLocale } from "@/i18n";
import { BridgeAttentionInbox } from "@/components/layout/BridgeAttentionInbox";
import { StaveDesignProvider } from "@/components/system/StaveDesignProvider";
import type { BridgeAttentionItem } from "@/lib/bridge/attention-projection";
import { useAppStore } from "@/store/app.store";
import "@/components/aui/styles.css";
import "@/globals.css";

const params = new URLSearchParams(location.search);
applyAppLocale(params.get("locale") === "ko" ? "ko" : "en");
useAppStore.persist.setOptions({ name: "bridge-attention-inbox-focus-fixture" });

const HOUR_MS = 60 * 60 * 1000;

/** `waitedMs`: how long ago the wait began, so the row's age reads under, past and well past the thresholds. */
function need(id: string, kind: BridgeAttentionItem["kind"], title: string, waitedMs: number): BridgeAttentionItem {
  return {
    waitingSince: new Date(Date.now() - waitedMs).toISOString(),
    id,
    kind,
    priority: 0,
    repositoryPath: "/tmp/bridge-focus-fixture",
    repositoryName: "fixture",
    workspaceId: "ws-fixture",
    workspaceName: "deploy",
    taskId: `task-${id}`,
    taskTitle: title,
    ...(kind === "approval" ? { requestId: `request-${id}` } : {}),
    notificationId: `notification-${id}`,
    createdAt: "2026-11-03T00:00:00.000Z",
    source: "notification",
  };
}

const NEEDS = [
  need("one", "approval", "Ship the release", 5 * 60 * 1000),
  need("two", "run-failed", "Tune the search index", 2 * HOUR_MS),
  need("three", "approval", "Rotate the deploy key", 30 * HOUR_MS),
];

/**
 * The inbox with the write each row action makes: the row turns busy, and a
 * beat later the row leaves, as a persistence round trip does in the app.
 */
function Fixture() {
  const [items, setItems] = useState(NEEDS);
  const [busyId, setBusyId] = useState<string | null>(null);
  const leave = useCallback((target: BridgeAttentionItem) => {
    setBusyId(target.id);
    window.setTimeout(() => {
      setItems((current) => current.filter((item) => item.id !== target.id));
      setBusyId(null);
    }, 80);
  }, []);
  const noop = () => {};
  return (
    <StaveDesignProvider>
      <main>
        <BridgeAttentionInbox
          items={items}
          selectedAttentionId={null}
          busyAttentionId={busyId}
          onOpen={noop}
          onOpenTask={noop}
          onMarkRead={leave}
          onDismiss={leave}
          onSnooze={leave}
          onOpenPr={noop}
          onClearReview={noop}
          onRestoreSnoozed={noop}
          onClearSelection={noop}
        />
      </main>
    </StaveDesignProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Fixture />);
