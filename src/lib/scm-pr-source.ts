import type { SourceControlStatusItem } from "./source-control-status";

/** The local HEAD and selected working tree contents reviewed before publishing a PR. */
export interface ScmPrSource {
  headOid: string;
  filesDigest: string;
}

export interface ScmStatusArgs {
  cwd?: string;
  sourcePaths?: string[];
}

export interface ScmCommitArgs {
  message: string;
  cwd?: string;
  paths?: string[];
  expectedSource?: ScmPrSource;
}

export interface PrPublishSource {
  branch: string;
  headOid: string;
}

export const GIT_OID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/** A rename must include both its old and new paths in a path-limited commit. */
export function selectedScmCommitPaths(items: readonly SourceControlStatusItem[]) {
  return items.flatMap((item) =>
    item.oldPath && (item.indexStatus === "R" || item.workingTreeStatus === "R")
      ? [item.path, item.oldPath]
      : [item.path],
  );
}
