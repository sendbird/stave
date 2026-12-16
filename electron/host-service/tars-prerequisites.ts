import { createHash } from "node:crypto";
import { z } from "zod";
import { tarsProfileIdOf } from "../../src/lib/tars/profile-id";
import type { TarsQueueWait, TarsResponsibility, TarsPrerequisiteWait } from "../../src/lib/tars/types";
import { parseGitRemoteRepository } from "./git-remote-repository";
import type { TarsPublishRunner } from "./tars-publish";

type Work = TarsResponsibility;
type Wait = Extract<TarsQueueWait, { code: "prerequisite" }>;
const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

export function prerequisitesOf(row: Work): NonNullable<Work["prerequisites"]> {
  return row.prerequisites ?? (row.afterWorkId ? [{ workId: row.afterWorkId }] : []);
}

/** Show the most actionable blocker even when an earlier prerequisite is running. */
export function assessPrerequisites(row: Work, get: (id: string) => Work | null | undefined, busy: (parent: Work) => boolean) {
  const files: Work[] = [];
  const satisfied: NonNullable<Wait["satisfied"]> = [];
  const blockers: { rank: number; blocker: TarsPrerequisiteWait }[] = [];
  for (const edge of prerequisitesOf(row)) {
    const parent = get(edge.workId);
    const visible = parent && tarsProfileIdOf(parent) === tarsProfileIdOf(row) ? parent : null;
    const blocker: TarsPrerequisiteWait = visible
      ? { workId: visible.id, title: visible.title, state: visible.state }
      : { title: null, state: null };
    let rank = 1;
    if (!visible || visible.state === "cancelled") rank = 5;
    else {
      const pr = visible.publication;
      const stop = pr?.watch?.stopped;
      if (edge.needsFiles && pr?.state === "opened" && pr.url?.startsWith("https://") && URL.canParse(pr.url)) blocker.pullRequest = pr.url;
      if (edge.needsFiles && (visible.repositoryPath !== row.repositoryPath || stop === "closed" || stop === "mergedDifferentHead")) {
        blocker.merge = "unavailable";
        rank = 5;
      } else if (visible.state === "blocked" || visible.state === "paused" || visible.state === "takenOver") rank = 3;
      else if (visible.state === "completed" && !visible.executionPending && !busy(visible)) {
        if (!edge.needsFiles) {
          satisfied.push({ workId: visible.id, title: visible.title, merged: false });
          continue;
        }
        if (pr?.state === "opened" && pr.commit && visible.agentRunId && pr.agentRunId === visible.agentRunId && stop === "merged" &&
            (!pr.checks?.headSha || pr.checks.headSha === pr.commit)) {
          satisfied.push({ workId: visible.id, title: visible.title, merged: true });
          files.push(visible);
          continue;
        }
        blocker.merge = stop === "merged" ? "unavailable" : stop === "unavailable" ? "unconfirmed"
          : pr?.state === "opened" ? "waiting" : "unpublished";
        rank = stop === "merged" ? 5 : blocker.merge === "waiting" ? 2 : 4;
      } else if (visible.state === "resultReady") rank = 2;
    }
    blockers.push({ rank, blocker });
  }
  const [first, ...rest] = blockers.sort((a, b) => b.rank - a.rank);
  const wait: Wait | null = first ? { code: "prerequisite", ...first.blocker,
    ...(satisfied.length ? { satisfied } : {}),
    ...(rest.length ? { others: rest.map(item => item.blocker) } : {}) } : null;
  return { wait, files };
}

/** Keep the proof tied to the same runs, publications and revisions across recovery. */
export function mergedInputs(files: readonly Work[]) {
  return createHash("sha256").update(JSON.stringify(files.map(({ id, agentRunId, publication: pr }) =>
    [id, agentRunId, pr?.url, pr?.number, pr?.branch, pr?.commit, pr?.base]))).digest("hex");
}

const mergedPr = z.object({
  state: z.literal("MERGED"), number: z.number().int().positive(), url: z.string(), isCrossRepository: z.literal(false),
  baseRefName: z.string().min(1), headRefName: z.string(), headRefOid: z.string().regex(oid),
  mergeCommit: z.object({ oid: z.string().regex(oid) }),
});

/** Fetch objects only. A squash or rebase can put a different commit on the base. */
export async function resolveMergedBase(row: Work, files: readonly Work[], run: TarsPublishRunner, signal?: AbortSignal): Promise<string> {
  const fail = (): never => { throw new Error("Could not verify the merged prerequisite on the remote base."); };
  const read = async (command: "git" | "gh", args: string[]) => {
    signal?.throwIfAborted();
    const result = await run(command, args, row.repositoryPath);
    signal?.throwIfAborted();
    if (!result.ok || result.stdoutTruncated) fail();
    return result.stdout.trim();
  };
  const origin = parseGitRemoteRepository(await read("git", ["remote", "get-url", "origin"]));
  if (!origin || !files.length) return fail();
  const merges = new Set<string>();
  let base: string | undefined;
  for (const parent of files) {
    const pr = parent.publication;
    if (!pr?.number || !pr.url || pr.watch?.stopped !== "merged" || parent.repositoryPath !== row.repositoryPath) return fail();
    const repo = parseGitRemoteRepository(pr.url);
    if (!repo || repo.host !== origin.host || repo.owner !== origin.owner || repo.name !== origin.name) return fail();
    const live = mergedPr.parse(JSON.parse(await read("gh", ["pr", "view", String(pr.number),
      "--json=state,number,url,isCrossRepository,baseRefName,headRefName,headRefOid,mergeCommit"])));
    if (live.number !== pr.number || live.url !== pr.url || live.headRefName !== pr.branch || live.headRefOid !== pr.commit ||
        live.baseRefName !== pr.base || (base && base !== live.baseRefName)) return fail();
    base = live.baseRefName;
    merges.add(live.mergeCommit.oid);
  }
  const ref = "refs/heads/" + base;
  await read("git", ["check-ref-format", ref]);
  const [tip, name] = (await read("git", ["ls-remote", "--exit-code", "--refs", "origin", ref])).split("\t");
  if (!tip || !oid.test(tip) || name !== ref) return fail();
  await read("git", ["fetch", "--no-tags", "--no-write-fetch-head", "--no-recurse-submodules", "origin", tip]);
  const start = row.mergedBase?.commit ?? tip;
  const ancestor = (a: string, b: string) => read("git", ["--no-replace-objects", "merge-base", "--is-ancestor", a, b]);
  if (start !== tip) await ancestor(start, tip);
  for (const commit of merges) await ancestor(commit, start);
  return start;
}
