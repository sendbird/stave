import type { InlineNotice } from "./create-pr-dialog-panels";
import type { ConcretePrMergeMethod, RepoMergeSettings } from "../TopBarOpenPR.utils";
import type { ScmPrSource } from "@/lib/scm-pr-source";
import type { PrePrReviewFinding } from "@/lib/source-control-review";
import type { SourceControlStatusItem } from "@/lib/source-control-status";
import { createDialogPendingState, createDialogRecovery } from "../background-dialog-operation";

export const pendingPrCreations = createDialogPendingState();
export const latestPrDraftByPath = new Map<string, symbol>();
export const pendingMerges = createDialogPendingState();
export const mergeRecovery = createDialogRecovery<{
  method: ConcretePrMergeMethod;
  repoSettings: RepoMergeSettings | undefined;
  error: string;
}>();

export const createPrRecovery = createDialogRecovery<{
  generation: symbol;
  branch: string | undefined;
  source: ScmPrSource | undefined;
  notice: InlineNotice | null;
  selectedTargetBranch: string;
  createStackedPr: boolean;
  targetBranchOptions: string[];
  repoMergeSettings: RepoMergeSettings | undefined;
  dialogMergeMethod: ConcretePrMergeMethod;
  dialogAutoMerge: boolean;
  dialogDraft: boolean;
  prTitle: string;
  prBody: string;
  deselectedPaths: Set<string>;
  draft: {
    files: SourceControlStatusItem[];
    selected: string[];
    commit: string;
    didCommit: boolean;
    expanded: boolean;
    findings: PrePrReviewFinding[];
    truncated: boolean;
    verification: Array<{ scriptId: string; message: string; blocking: boolean }>;
    blocking: boolean;
  };
}>();
