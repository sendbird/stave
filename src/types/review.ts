export type ReviewCommentSide = "original" | "modified";

export interface ReviewComment {
  id: string;
  filePath: string;
  line?: number;
  side?: ReviewCommentSide;
  baseRevision?: string;
  body: string;
  createdAt: string;
}

export interface ReviewCommentDraft {
  filePath: string;
  line: number;
  side: ReviewCommentSide;
  baseRevision?: string;
  body: string;
}
