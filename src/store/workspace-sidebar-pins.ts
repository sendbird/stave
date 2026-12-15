import type { AppSettings } from "@/store/app-settings";
import { moveArrayItem } from "@/store/repository.utils";

/** Reorder the pin slots of one list without moving pins from other lists. */
export function moveWorkspacePinGroup(
  pins: string[],
  groups: (readonly string[])[],
  fromIndex: number,
  toIndex: number,
): string[] {
  const orderedGroups = moveArrayItem(groups, fromIndex, toIndex);
  if (orderedGroups === groups) return pins;
  const ordered = orderedGroups.flat();
  const groupIds = new Set(ordered);
  const currentIds = new Set(pins);
  if (ordered.some((id) => !currentIds.has(id))) return pins;
  let index = 0;
  return pins.map((id) => groupIds.has(id) ? ordered[index++]! : id);
}

export function forgetWorkspacePins(
  settings: AppSettings,
  workspaceIds: ReadonlySet<string>,
): { settings?: AppSettings } {
  if (workspaceIds.size === 0) return {};
  const pins = settings.sidebarPinnedWorkspaceIds;
  const retained = pins.filter((id) => !workspaceIds.has(id));
  return retained.length === pins.length ? {} : {
    settings: { ...settings, sidebarPinnedWorkspaceIds: retained },
  };
}
