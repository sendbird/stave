import { describe, expect, test } from "bun:test";
import { buildLensAnnotationsAttachment } from "@/lib/lens/lens-annotation-attachment";
import { normalizeLensAnnotationPayload } from "@/lib/lens/lens-annotation-schema";
import { getDraftImageContexts } from "@/store/prompt-draft-context";

import { getLensCommentImageId } from "@/lib/lens/lens-annotation-attachment";
import { buildPromptDraftDisplayPartsForSend } from "@/store/prompt-draft-message-content";
import type { PromptDraft } from "@/types/chat";

describe("prompt draft message content", () => {
  test("selects the screenshot from the annotation's lens session", () => {
    const workspaceId = "workspace-1";
    const annotationId = "annotation-1";
    const draft: PromptDraft = {
      text: "",
      attachedFilePaths: [],
      attachments: [
        {
          kind: "lens-annotations",
          id: "lens-annotations:workspace-1:lens-a",
          workspaceId,
          lensSessionId: "lens-a",
          label: "Lens comments",
          count: 1,
          summary: "1. Fix spacing",
          content: "[Lens Visual Comments]",
          annotations: [
            {
              id: annotationId,
              kind: "element",
              pin: 1,
              rect: { x: 0, y: 0, width: 10, height: 10 },
              comment: "Fix spacing",
              createdAt: "2026-07-22T00:00:00.000Z",
            },
          ],
        },
        {
          kind: "image",
          id: getLensCommentImageId({
            workspaceId,
            lensSessionId: "lens-a",
            annotationId,
          }),
          dataUrl: "data:image/png;base64,session-a",
          label: "Session A",
        },
        {
          kind: "image",
          id: getLensCommentImageId({
            workspaceId,
            lensSessionId: "lens-b",
            annotationId,
          }),
          dataUrl: "data:image/png;base64,session-b",
          label: "Session B",
        },
      ],
    };

    expect(buildPromptDraftDisplayPartsForSend(draft)).toEqual([
      {
        type: "image_context",
        dataUrl: "data:image/png;base64,session-a",
        label: "Fix spacing",
        mimeType: "image/png",
        lensFeedback: { workspaceId, lensSessionId: "lens-a", annotation: draft.attachments[0].annotations[0] },
      },
    ]);
  });
});

test("multi-target comments format each target and send pasted images independently of automatic screenshots", () => {
  const bounds = { x: 10, y: 20, width: 30, height: 40 };
  const image = "data:image/jpeg;base64,/9j/AA==";
  const annotation = normalizeLensAnnotationPayload({
    id: "multi", kind: "element", pin: 3, rect: bounds, selector: "#primary",
    comment: "Align these elements", createdAt: "2026-12-09T12:00:00Z",
    additionalTargets: [{ selector: "#secondary", bounds }],
    pastedImage: image,
  }, { documentId: "doc", url: "http://localhost/", title: "fixture" });
  const attachment = buildLensAnnotationsAttachment({
    workspaceId: "ws",
    lensSessionId: "lens",
    annotations: [annotation],
    sourceMappingConfig: { heuristic: true, reactDebugSource: false },
  });
  expect(attachment.content).toContain("#primary");
  expect(attachment.content).toContain('Additional target:** "#secondary" at (10, 20) 30x40');
  expect(attachment.content).toContain("Clipboard image");
  expect(attachment.displayContent).toContain("#primary, #secondary");
  const draft = { text: "", attachments: [attachment], attachedFilePaths: [] };
  expect(getDraftImageContexts({ promptDraft: draft, includeLensCommentImages: false }))
    .toEqual([expect.objectContaining({ dataUrl: image, mimeType: "image/jpeg" })]);
  const parts = buildPromptDraftDisplayPartsForSend(draft);
  expect(parts).toEqual([
    expect.objectContaining({ type: "image_context", dataUrl: image }),
    expect.objectContaining({ type: "text", lensFeedback: expect.objectContaining({ annotation }) }),
  ]);
});
