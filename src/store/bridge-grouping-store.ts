import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { BridgeGrouping } from "@/lib/bridge/status-groups";
// temporary-migration: bridge-names
import { moveBridgeStorage } from "@/lib/bridge/move-storage";
if (typeof window !== "undefined") {
  try {
    moveBridgeStorage(window.localStorage, "stave-fleet-grouping", "stave-bridge-grouping");
  } catch {
    // The browser may disallow storage. Keep the previous key for a later launch.
  }
}
// end temporary-migration: bridge-names
export const useBridgeGroupingStore = create(persist<{ grouping: BridgeGrouping; setGrouping: (grouping: BridgeGrouping) => void }>((set) => ({
  grouping: "default",
  setGrouping: (grouping) => set({ grouping }),
}), { name: "stave-bridge-grouping", partialize: (state) => ({ grouping: state.grouping }) as typeof state }));
