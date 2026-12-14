import { create } from "zustand";

/**
 * What Bridge View had selected, kept outside the surface so it survives a
 * round trip: open a task from Bridge, go back, and the same agent row is
 * still open.
 */
interface BridgeViewState {
  /**
   * The agent row open in Bridge's tree. `undefined` until the user picks one
   * (the first row opens); `null` when they closed it.
   */
  openAgentKey: string | null | undefined;
  setOpenAgentKey: (key: string | null) => void;
}

export const useBridgeViewStore = create<BridgeViewState>((set) => ({
  openAgentKey: undefined,
  setOpenAgentKey: (key) =>
    set((state) => (state.openAgentKey === key ? state : { openAgentKey: key })),
}));
