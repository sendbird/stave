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
 * - `mergeEffect`: whether merging the branch would change the base.
 * - `defaultBranchCommits`: the default branch as commits to compare with.
 *
 * `git merge-tree --write-tree` changes no ref, index or checkout. It can leave
 * unreferenced objects that Git's own garbage collection removes. The merge is
 * computed with Git's built-in text merge and without Git attributes
 * (`--attr-source`, Git 2.41+): a merge driver or `merge=union` could otherwise
 * drop the branch's change and make an unmerged branch look merged. An older
 * Git fails the command, which answers false.
 *
 * Used by: `workspace-cleanup-runtime.ts`, `delegated-workspace-cleanup.ts`.
 */
import { readFileSync } from "node:fs";

export type MergeEvidenceGit = (cwd: string, args: string[], signal?: AbortSignal) => Promise<{ ok: boolean; stdout: string }>;

const SHA = /^[0-9a-f]{40,64}$/i;
const firstLine = (text: string) => text.split("\n", 1)[0]?.trim() ?? "";

/** Whether a Git attributes file that cannot be overridden sets a merge rule. A missing file sets none; an unreadable one counts as set. */
function setsMergeRule(path: string) {
  try { return /\bmerge\b/.test(readFileSync(path, "utf8")); }
  catch (error) { return (error as NodeJS.ErrnoException).code !== "ENOENT"; }
}

/**
 * The tree a plain three-way merge of `branch` into `base` produces: `clean`
 * with that tree, `conflict`, or `unknown` when Git could not compute it.
 *
 * Merge drivers are kept out of the merge. A custom driver or `merge=union`
 * can resolve a conflict by keeping the base's side, which would report a
 * change that never reached the base as already in it. So the default driver
 * is forced to Git's built-in text merge (`merge.default`), in-tree attributes
 * are replaced by an empty tree and the user's attributes file is unset. The
 * repository's `info/attributes` and the system attributes file cannot be
 * overridden, so a merge rule in either answers `unknown`, and so does a
 * user-defined driver named `text`, which Git would pick over its own.
 */
async function plainMerge(git: MergeEvidenceGit, cwd: string, base: string, branch: string, signal?: AbortSignal): Promise<{ kind: "clean"; tree: string } | { kind: "conflict" | "unknown" }> {
  const [info, system, textDriver] = await Promise.all([
    git(cwd, ["rev-parse", "--path-format=absolute", "--git-path", "info/attributes"], signal),
    git(cwd, ["var", "GIT_ATTR_SYSTEM"], signal),
    git(cwd, ["config", "--get-regexp", "^merge\\.text\\."], signal),
  ]);
  // Git prefers a user-defined driver named `text` over its built-in one, so forcing
  // `merge.default=text` would run it. `git config` exits 1 when nothing matches.
  if (textDriver.ok || textDriver.stdout.trim()) return { kind: "unknown" };
  const infoPath = firstLine(info.stdout);
  if (!info.ok || !infoPath || setsMergeRule(infoPath)) return { kind: "unknown" };
  // Git prints nothing here when it was built or told to read no system attributes.
  const systemPath = firstLine(system.stdout);
  if (!system.ok || (systemPath && setsMergeRule(systemPath))) return { kind: "unknown" };
  const empty = await git(cwd, ["hash-object", "-t", "tree", "/dev/null"], signal);
  const emptyTree = firstLine(empty.stdout);
  if (!empty.ok || !SHA.test(emptyTree)) return { kind: "unknown" };
  // Exit 0 is a clean merge and prints its tree first; a conflict exits 1 and still prints a tree.
  const merged = await git(cwd, ["-c", "core.attributesFile=", "-c", "merge.default=text", `--attr-source=${emptyTree}`, "merge-tree", "--write-tree", "--no-messages", base, branch], signal);
  const tree = firstLine(merged.stdout);
  if (!SHA.test(tree)) return { kind: "unknown" };
  return merged.ok ? { kind: "clean", tree } : { kind: "conflict" };
}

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
  const merged = await plainMerge(git, cwd, base, branch, signal);
  return merged.kind === "clean" && merged.tree === baseTree;
}

/**
 * What merging `branch` into `base` would do to `base`: `changes` when the
 * merge is clean and the result differs (the base provably lacks something the
 * branch has, for example a cherry-pick the base reverted afterwards),
 * `unchanged` when it is clean and the same, `conflict`, or `unknown` when Git
 * could not compute it.
 */
export async function mergeEffect(git: MergeEvidenceGit, cwd: string, base: string, branch: string, signal?: AbortSignal): Promise<"changes" | "unchanged" | "conflict" | "unknown"> {
  const baseTree = await git(cwd, ["rev-parse", `${base}^{tree}`], signal);
  if (!baseTree.ok || !SHA.test(firstLine(baseTree.stdout))) return "unknown";
  const merged = await plainMerge(git, cwd, base, branch, signal);
  return merged.kind !== "clean" ? merged.kind : merged.tree === firstLine(baseTree.stdout) ? "unchanged" : "changes";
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
