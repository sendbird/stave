import type { LensAnnotation } from "./lens.types";
import type { ListLensReviewRecordsArgs, LensReviewRecord, SaveLensReviewRecordArgs, SetLensReviewVerdictArgs } from "./lens-review-record";

export interface LensReviewTarget {
  workspaceId: string;
  lensSessionId?: string;
}
export interface LensAutomationState extends LensReviewTarget {
  paused: boolean;
  /** Who paused agent access: the Pause button, or direct input on the page while an agent was active. */
  pausedBy?: "user" | "page-input";
  running: number;
  tool?: string;
  capturedAt?: string;
  preview?: string;
  redactions?: number;
}
export interface LensReviewApi {
  getAutomation: (args: LensReviewTarget & { includePreview?: boolean }) => Promise<{ ok: boolean; state?: LensAutomationState; message?: string }>;
  setAutomationPaused: (args: LensReviewTarget & { paused: boolean }) => Promise<{ ok: boolean; state?: LensAutomationState; message?: string }>;
  /** `viewport`: the page's viewport differs from the capture's; `viewport` is what the page measured. */
  compareAnnotation: (args: LensReviewTarget & { annotation: LensAnnotation }) => Promise<{ ok: boolean; dataUrl?: string; documentId?: string; pageKey?: string; message?: string;
    code?: "viewport"; viewport?: { width: number; height: number; devicePixelRatio: number } }>;
  /** A task's Lens review records, newest first; a confirmation of a page no longer shown comes back as needing a re-check. */
  listReviewRecords: (args: ListLensReviewRecordsArgs) => Promise<{ ok: boolean; records?: LensReviewRecord[]; message?: string }>;
  saveReviewRecord: (args: SaveLensReviewRecordArgs) => Promise<LensReviewRecordResponse>;
  setReviewRecordVerdict: (args: SetLensReviewVerdictArgs) => Promise<LensReviewRecordResponse>;
  readReviewRecordImage: (args: { id: string }) => Promise<{ ok: boolean; dataUrl?: string; code?: "not-found"; message?: string }>;
}

/** `page-changed`: the page is no longer the captured document, so it cannot be confirmed from this capture. */
export type LensReviewRecordResponse = {
  ok: boolean;
  record?: LensReviewRecord;
  code?: "page-changed" | "invalid-image" | "not-found";
  message?: string;
};
