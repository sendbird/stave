import type { ReviewComment } from "@/types/review";

/** One stop per unresolved comment, independent of its delivery state. */
export function reviewStops(comments: readonly ReviewComment[]) {
  return Array.from(new Map(comments.map(comment => [comment.id, comment])).values()).sort((a, b) =>
    a.filePath.localeCompare(b.filePath, undefined, { numeric: true }) ||
    (a.line ?? 0) - (b.line ?? 0) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

export async function reviewFilesToConfirm(
  comments: readonly ReviewComment[],
  revision: (path: string) => Promise<string | undefined>,
) {
  const files = new Map<string, Set<string | undefined>>();
  for (const comment of comments) {
    const revisions = files.get(comment.filePath) ?? new Set<string | undefined>();
    revisions.add(comment.baseRevision);
    files.set(comment.filePath, revisions);
  }
  const changed: string[] = [];
  for (const [path, revisions] of files) {
    if (revisions.size !== 1 || revisions.has(undefined)) {
      changed.push(path);
      continue;
    }
    const current = await revision(path).catch(() => undefined);
    if (!current || !revisions.has(current)) changed.push(path);
  }
  return changed;
}
