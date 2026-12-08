import { z } from "zod";
import { GitPathSchema } from "./schemas";
import { GIT_OID_PATTERN } from "../../../src/lib/scm-pr-source";

const paths = z.array(GitPathSchema).max(1000);

export const ScmStatusArgsSchema = z.object({
  cwd: z.string().max(4096).optional(),
  sourcePaths: paths.optional(),
}).strict();

/** Commit request; selected paths limit the commit to the files chosen in Create PR. */
export const ScmCommitArgsSchema = z
  .object({
    cwd: z.string().max(4096).optional(),
    message: z.string(),
    paths: paths.min(1).optional(),
    expectedSource: z.object({
      headOid: z.string().regex(GIT_OID_PATTERN),
      filesDigest: z.string().regex(/^[0-9a-f]{64}$/),
    }).strict().optional(),
  })
  .strict()
  .refine((args) => !args.expectedSource || args.paths !== undefined);
