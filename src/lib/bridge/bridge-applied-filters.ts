import { i18n } from "@/i18n/runtime";
import { BRIDGE_TABLE_FILTER_OPTIONS, type BridgeTaskTableFilter } from "./task-rows";
import { BRIDGE_OWNER_FILTER_OPTIONS, type BridgeOwnerFilter } from "./task-owner";

export type BridgeAppliedFilter = {
  id: "status" | "owner" | "query";
  property: string;
  operator: string;
  value: string;
};

/**
 * The Bridge board's filters that narrow it from its default (Active, every
 * owner, no search), as removable chips. Removing `status` returns the board
 * to Active, removing `owner` to every owner, and removing `query` clears the
 * search.
 */
export function bridgeAppliedFilters(args: {
  filter: BridgeTaskTableFilter;
  owner?: BridgeOwnerFilter;
  query: string;
}): BridgeAppliedFilter[] {
  const filters: BridgeAppliedFilter[] = [];
  if (args.filter !== "active") {
    const option = BRIDGE_TABLE_FILTER_OPTIONS.find((candidate) => candidate.value === args.filter);
    filters.push({
      id: "status",
      property: i18n.t("bridge:bridgeView.appliedStatus"),
      operator: i18n.t("bridge:bridgeView.appliedIs"),
      value: option?.label ?? args.filter,
    });
  }
  if (args.owner && args.owner !== "all") {
    const option = BRIDGE_OWNER_FILTER_OPTIONS.find((candidate) => candidate.value === args.owner);
    filters.push({
      id: "owner",
      property: i18n.t("bridge:ownerFilter.label"),
      operator: i18n.t("bridge:bridgeView.appliedIs"),
      value: option?.label ?? args.owner,
    });
  }
  const query = args.query.trim();
  if (query) {
    filters.push({
      id: "query",
      property: i18n.t("bridge:bridgeView.appliedSearch"),
      operator: i18n.t("bridge:bridgeView.appliedContains"),
      value: query,
    });
  }
  return filters;
}
