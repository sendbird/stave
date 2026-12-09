import { describe, expect, test } from "bun:test";
import { collectLensDraftAnnotations } from "../electron/main/browser/browser-draft-annotations";
import type { LensAnnotation } from "../src/lib/lens/lens.types";

const comment = (id: string, pin: number) => ({ id, pin, comment: id }) as unknown as LensAnnotation;
const lens = (args: { workspaceId?: string; lensSessionId?: string; annotations: LensAnnotation[] }) => ({
  kind: "lens-annotations" as const,
  id: `lens-annotations:${args.workspaceId ?? "ws"}`,
  workspaceId: args.workspaceId ?? "ws",
  ...(args.lensSessionId ? { lensSessionId: args.lensSessionId } : {}),
  label: "Visual comments",
  count: args.annotations.length,
  summary: "",
  content: "",
  annotations: args.annotations,
});

describe("collectLensDraftAnnotations", () => {
  test("returns unsent comments for one Lens session, grouped by task and ordered by pin", () => {
    const shell = {
      tasks: [{ id: "t1", title: "Fix header" }, { id: "t2", title: "Other" }] as never,
      promptDraftByTask: {
        t1: { text: "", attachedFilePaths: [], attachments: [lens({ annotations: [comment("b", 3), comment("a", 1)] })] },
        t2: { text: "", attachedFilePaths: [], attachments: [lens({ lensSessionId: "preview", annotations: [comment("c", 2)] })] },
        t3: { text: "", attachedFilePaths: [], attachments: [lens({ workspaceId: "other", annotations: [comment("d", 1)] })] },
      },
    };
    expect(collectLensDraftAnnotations(shell, { workspaceId: "ws" })).toEqual([
      { taskId: "t1", taskTitle: "Fix header", annotations: [comment("a", 1), comment("b", 3)] },
    ]);
    expect(collectLensDraftAnnotations(shell, { workspaceId: "ws", lensSessionId: "preview" }).map((item) => item.taskId)).toEqual(["t2"]);
  });

  test("includes comments staged in the prompt batch, once per comment id", () => {
    const batched = lens({ annotations: [comment("b", 2), comment("a", 1)] });
    const shell = {
      tasks: [{ id: "t1", title: "Fix header" }] as never,
      promptDraftByTask: {
        t1: {
          text: "",
          attachedFilePaths: [],
          attachments: [lens({ annotations: [comment("c", 3), comment("a", 1)] })],
          promptBatch: [
            { id: "batch-1", createdAt: "2026-01-01T00:00:00Z", content: "First", attachments: [batched] },
            { id: "batch-2", createdAt: "2026-01-01T00:00:01Z", content: "Second" },
            { id: "batch-3", createdAt: "2026-01-01T00:00:02Z", content: "Other", attachments: [lens({ lensSessionId: "preview", annotations: [comment("d", 4)] })] },
          ],
        },
      },
    };
    expect(collectLensDraftAnnotations(shell, { workspaceId: "ws" })).toEqual([
      { taskId: "t1", taskTitle: "Fix header", annotations: [comment("a", 1), comment("b", 2), comment("c", 3)] },
    ]);
    expect(collectLensDraftAnnotations(shell, { workspaceId: "ws", lensSessionId: "preview" })[0]?.annotations).toEqual([comment("d", 4)]);
  });

  test("an empty or missing shell reads as no drafts", () => {
    expect(collectLensDraftAnnotations(null, { workspaceId: "ws" })).toEqual([]);
    expect(collectLensDraftAnnotations({ tasks: [], promptDraftByTask: {} }, { workspaceId: "ws" })).toEqual([]);
  });
});
