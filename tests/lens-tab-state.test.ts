import { afterAll, expect, test } from "bun:test";
import type { LensStateChangedPayload } from "@/lib/lens/lens.types";

type Listener = (payload: LensStateChangedPayload) => void;
const previousWindow = (globalThis as { window?: unknown }).window;
let emit: Listener | undefined;
(globalThis as { window?: unknown }).window = {
  api: { lens: { subscribeStateChangedEvents: (listener: Listener) => { emit = listener; return () => {}; } } },
};
const { clearLensTabState, getLensTabState, subscribeLensTabState } = await import("@/components/panes/lens-tab-state");

afterAll(() => {
  (globalThis as { window?: unknown }).window = previousWindow;
});

function payload(workspaceId: string, url: string): LensStateChangedPayload {
  return { workspaceId, lensSessionId: "default", url, title: "Same title", canGoBack: false, canGoForward: false, loading: false };
}

test("each workspace's default Lens tab keeps its own page state", () => {
  let notifiedA = 0;
  let notifiedB = 0;
  const stopA = subscribeLensTabState("ws-a", "default", () => { notifiedA += 1; });
  const stopB = subscribeLensTabState("ws-b", "default", () => { notifiedB += 1; });
  expect(emit).toBeDefined();
  emit!(payload("ws-a", "https://a.example/page"));
  emit!(payload("ws-b", "https://b.example/page"));
  expect(getLensTabState("ws-a", "default").url).toBe("https://a.example/page");
  expect(getLensTabState("ws-b", "default").url).toBe("https://b.example/page");
  expect([notifiedA, notifiedB]).toEqual([1, 1]);
  expect(getLensTabState(null, "default").url).toBeUndefined();
  clearLensTabState("ws-b", "default");
  expect(getLensTabState("ws-b", "default").url).toBeUndefined();
  expect(getLensTabState("ws-a", "default").url).toBe("https://a.example/page");
  stopA();
  stopB();
});
