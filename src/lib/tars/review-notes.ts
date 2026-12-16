import type { ScmReviewFileDiffArgs, ScmReviewFileDiffResult } from "../review/review-diff-contract";

/** In-memory only. Bind both sides of the diff, including uncommitted edits. */
export interface TarsReviewNote {
  id: string;
  file: ScmReviewFileDiffArgs;
  head: string | null;
  quote: string;
  comment: string;
  fingerprint: string;
}

export async function reviewFingerprint(before: string, after: string) {
  const bytes = new TextEncoder().encode(JSON.stringify([before, after]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, value => value.toString(16).padStart(2, "0")).join("");
}

/** Read each path once. Missing, binary and unreadable files need manual review too. */
export async function changedReviewNotes(notes: readonly TarsReviewNote[], read?: (args: ScmReviewFileDiffArgs) => Promise<ScmReviewFileDiffResult>) {
  const seen = new Map<string, string | null>();
  const changed = new Set<string>();
  for (const note of notes) {
    const key = JSON.stringify(note.file);
    if (!seen.has(key)) {
      try {
        const diff = await read?.(note.file);
        seen.set(key, diff?.ok && !diff.binary ? await reviewFingerprint(diff.oldContent, diff.newContent) : null);
      } catch { seen.set(key, null); }
    }
    if (note.fingerprint !== seen.get(key)) changed.add(note.id);
  }
  return changed;
}
