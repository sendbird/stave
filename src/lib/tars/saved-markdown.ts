import { z } from "zod";

export const reportFileArchiveRunIdentity = (runId: string) => `stave-report-files:${runId}`;

const archiveName = /^[^:/\\\u0000-\u001f]+\.m(?:d|arkdown)$/i;

/** A report file's run namespace and name plus its content-addressed revision. */
export const TarsSavedMarkdownSchema = z.object({
  artifactId: z.string().max(517).refine((value) =>
    /^[a-f0-9]{16}:/.test(value) && archiveName.test(value.slice(17))),
  revision: z.string().regex(/^[a-f0-9]{24}$/),
  name: z.string().min(1).max(500).regex(archiveName),
}).strict();
export type TarsSavedMarkdown = z.infer<typeof TarsSavedMarkdownSchema>;

export const TarsSavedMarkdownListSchema = z.array(TarsSavedMarkdownSchema).min(1).max(8)
  .refine((refs) => new Set(refs.map(({ artifactId, revision }) => JSON.stringify([artifactId, revision]))).size === refs.length);

/** Native picker paths supply identity hints only. The host resolves them against its own archive. */
export function tarsSavedMarkdownFromPath(filePath: string, name: string): TarsSavedMarkdown | undefined {
  const [archive, run, revision, filename] = filePath.replaceAll("\\", "/").split("/").slice(-4);
  if (archive !== "report-files" || filename !== name) return undefined;
  return TarsSavedMarkdownSchema.safeParse({ artifactId: `${run}:${filename}`, revision, name }).data;
}
