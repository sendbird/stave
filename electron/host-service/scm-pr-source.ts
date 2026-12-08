import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { GIT_OID_PATTERN, type ScmPrSource } from "../../src/lib/scm-pr-source";
import { runCommandArgs } from "../main/utils/command";

export async function readScmPrSource(args: { cwd?: string; paths: readonly string[] }): Promise<ScmPrSource> {
  const head = await runCommandArgs({ command: "git", commandArgs: ["rev-parse", "--verify", "HEAD"], cwd: args.cwd });
  const headOid = head.stdout.trim();
  if (!head.ok || !GIT_OID_PATTERN.test(headOid)) throw new Error("Could not read the PR source commit.");
  const digest = createHash("sha256");
  if (args.paths.length > 0) {
    const top = await runCommandArgs({ command: "git", commandArgs: ["rev-parse", "--show-toplevel"], cwd: args.cwd });
    if (!top.ok) throw new Error("Could not resolve the PR working tree.");
    const root = await fs.realpath(top.stdout.replace(/\r?\n$/, ""));
    for (const path of [...new Set(args.paths)].sort()) {
      digest.update(JSON.stringify([path, await readSelectedPath(root, path)]));
    }
  }
  return { headOid, filesDigest: digest.digest("hex") };
}

function isInside(root: string, path: string) {
  const fromRoot = relative(root, path);
  return !isAbsolute(fromRoot) && fromRoot !== ".." && !fromRoot.startsWith(`..${sep}`);
}

async function readSelectedPath(root: string, path: string) {
  const file = resolve(root, path);
  if (file === root || !isInside(root, file)) throw new Error("Invalid PR source path.");
  try {
    const parent = await fs.realpath(dirname(file));
    if (!isInside(root, parent)) throw new Error("PR source path leaves the working tree.");
    const stat = await fs.lstat(file);
    if (stat.isSymbolicLink()) return ["link", (await fs.readlink(file, { encoding: "buffer" })).toString("base64")];
    if (stat.isDirectory()) {
      // A gitlink records the submodule's commit, not its uncommitted files.
      await fs.lstat(resolve(file, ".git"));
      const { headOid } = await readScmPrSource({ cwd: file, paths: [] });
      return ["gitlink", headOid];
    }
    if (!stat.isFile()) throw new Error("Unsupported PR source file.");
    const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const contents = createHash("sha256");
      for await (const chunk of handle.createReadStream({ autoClose: false })) contents.update(chunk);
      return ["file", stat.mode & 0o111, contents.digest("hex")];
    } finally {
      await handle.close();
    }
  } catch (error) {
    if (["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "")) return ["missing"];
    throw error;
  }
}
