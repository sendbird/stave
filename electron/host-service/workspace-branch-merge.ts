/**
 * Evidence that a branch's work is already in another commit when Git's
 * ancestry says it is not. A squash merge, a rebase merge and a cherry-pick
 * all record the same change under new commit ids, so `git branch -d`,
 * `merge-base --is-ancestor` and `rev-list --not` still call the branch
 * unmerged.
 *
 * - `contentMergedInto`: merging the branch into the base would leave the base
 *   unchanged. Every change the branch made since their common ancestor is
 *   already in the base, so removing the branch loses none of its result.
 *   Like any squash merge, it does not keep the branch's intermediate commits.
 *   A conflict, a change the base reverted afterwards, a branch whose commits
 *   add up to no change and a merge Git cannot compute all answer false. A
 *   base that later rewrote the same lines conflicts too, so this recognizes a
 *   recent squash merge, not an old one; a merged pull request is the evidence
 *   for those (`workspace-cleanup-runtime.ts`).
 * - `commitsNotPickedInto`: the branch's commits that the base neither reaches
 *   nor carries as the same patch.
 * - `defaultBranchCommits`: the default branch as commits to compare with.
 *
 * `git merge-tree --write-tree` (Git 2.38+) changes no ref, index or checkout.
 * It can leave unreferenced objects that Git's own garbage collection removes.
 * An older Git fails the command, which answers false.
 *
 * Used by: `workspace-cleanup-runtime.ts`, `delegated-workspace-cleanup.ts`.
 */
export type MergeEvidenceGit = (cwd: string, args: string[], signal?: AbortSignal) => Promise<{ ok: boolean; stdout: string }>;

const SHA = /^[0-9a-f]{40,64}$/i;
const firstLine = (text: string) => text.split("\n", 1)[0]?.trim() ?? "";

/**
 * True when `base` already has the work of `branch`: it reaches the branch, or
 * the branch changed something and merging it would leave `base` unchanged.
 * Both are commits or refs.
 */
export async function contentMergedInto(git: MergeEvidenceGit, cwd: string, base: string, branch: string, signal?: AbortSignal): Promise<boolean> {
  const ancestor = await git(cwd, ["merge-base", base, branch], signal);
  const common = firstLine(ancestor.stdout);
  if (!ancestor.ok || !SHA.test(common)) return false;
  const read = await git(cwd, ["rev-parse", `${branch}^{commit}`, `${branch}^{tree}`, `${common}^{tree}`, `${base}^{tree}`], signal);
  const [tip, tipTree, commonTree, baseTree] = read.stdout.split("\n").map(line => line.trim());
  if (!read.ok || ![tip, tipTree, commonTree, baseTree].every(value => value && SHA.test(value))) return false;
  if (tip === common) return true;
  // Commits that add up to no change gave the base nothing to take. Their history
  // can still hold work, so they are not evidence of a merge.
  if (tipTree === commonTree) return false;
  // Exit 0 is a clean merge and prints its tree first; a conflict exits 1.
  const merged = await git(cwd, ["merge-tree", "--write-tree", "--no-messages", base, branch], signal);
  return merged.ok && firstLine(merged.stdout) === baseTree;
}

/**
 * The commits of `branch` that `base` neither reaches nor carries as the same
 * patch. A merge commit has no patch, so it always counts. Null when Git
 * cannot answer.
 */
export async function commitsNotPickedInto(git: MergeEvidenceGit, cwd: string, base: string, branch: string, signal?: AbortSignal): Promise<string[] | null> {
  const result = await git(cwd, ["rev-list", "--cherry-pick", "--right-only", `${base}...${branch}`], signal);
  if (!result.ok) return null;
  return result.stdout.split("\n").map(line => line.trim()).filter(line => SHA.test(line));
}

/**
 * The default branch as commits: its upstream (else `origin/<name>`) first,
 * because a local default branch is often behind, then the local branch.
 * Remote-tracking refs are read as they are; nothing is fetched.
 */
export async function defaultBranchCommits(git: MergeEvidenceGit, cwd: string, defaultBranch: string, signal?: AbortSignal): Promise<string[]> {
  if (!defaultBranch) return [];
  const local = `refs/heads/${defaultBranch}`;
  const upstream = await git(cwd, ["for-each-ref", "--format=%(upstream)", local], signal);
  const remote = (upstream.ok && firstLine(upstream.stdout)) || `refs/remotes/origin/${defaultBranch}`;
  const commits: string[] = [];
  for (const ref of [remote, local]) {
    const resolved = await git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], signal);
    const sha = resolved.stdout.trim();
    if (resolved.ok && SHA.test(sha) && !commits.includes(sha)) commits.push(sha);
  }
  return commits;
}
