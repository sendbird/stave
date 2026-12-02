/**
 * The value `git rev-parse --abbrev-ref HEAD` reports for a detached checkout. Stored as-is
 * so persisted workspace branch state stays a faithful mirror of git.
 */
export const DETACHED_HEAD_BRANCH = "HEAD";

/**
 * `git rev-parse --abbrev-ref HEAD` reports the literal string `HEAD` on a detached HEAD,
 * so that value means "no branch" rather than a branch named HEAD (Git refuses that name).
 */
export function isDetachedHead(branch?: string | null) {
  return branch?.trim() === DETACHED_HEAD_BRANCH;
}
