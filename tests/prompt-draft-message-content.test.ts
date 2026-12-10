import { describe, expect, test } from "bun:test";
import { buildLensAnnotationsAttachment } from "@/lib/lens/lens-annotation-attachment";
import { normalizeLensAnnotationPayload } from "@/lib/lens/lens-annotation-schema";
import { getDraftImageContexts } from "@/store/prompt-draft-context";

import { getLensCommentImageId } from "@/lib/lens/lens-annotation-attachment";
import { buildLensLogAttachment, getLensLogLabel } from "@/lib/lens/lens-log-attachment";
import { i18n } from "@/i18n/runtime";
import {
  buildPromptDraftContentForSend,
  buildPromptDraftDisplayContentForSend,
  buildPromptDraftDisplayPartsForSend,
} from "@/store/prompt-draft-message-content";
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

test("batched Lens logs and HTML comments appear in the sent message once, beside their batch text", () => {
  const log = buildLensLogAttachment("ws", "lens", {
    kind: "console",
    entry: { id: "c1", level: "error", text: "Failed to load cards", timestamp: "2026-12-09T12:00:00Z" },
  });
  const comment = {
    kind: "inline-render-comment" as const,
    id: "00000000-0000-4000-8000-000000000001",
    renderId: "render-id",
    title: "Totals",
    turnId: "turn-id",
    target: { selector: "#total", snippet: "Total" },
    comment: "Show the subtotal here.",
  };
  const logLabel = `${getLensLogLabel(log)} · ${log.summary}`;
  const commentLabel = `${i18n.t("session:inlineRender.commentAttachment")} · ${comment.comment}`;
  const draft: PromptDraft = {
    text: "Then fix both",
    attachedFilePaths: [],
    // The same log attached again in the draft is sent once.
    attachments: [log],
    promptBatch: [
      { id: "b1", createdAt: "2026-12-09T12:00:00Z", content: "Check this error", attachments: [log] },
      { id: "b2", createdAt: "2026-12-09T12:00:01Z", content: "", attachments: [comment] },
    ],
  };

  expect(buildPromptDraftDisplayPartsForSend(draft)).toEqual([
    { type: "text", text: "Check this error" },
    { type: "text", text: logLabel },
    { type: "text", text: commentLabel },
    { type: "text", text: "Then fix both" },
  ]);
  expect(buildPromptDraftDisplayContentForSend(draft)).toBe(
    ["Check this error", logLabel, commentLabel, "Then fix both"].join("\n\n"),
  );
});

test("sends, shows and restores a batched visual comment and a later comment from the same Lens tab", () => {
  // Both attachments of one Lens tab share an id.
  const comment = (annotationId: string, pin: number, text: string) => ({
    kind: "lens-annotations" as const,
    id: "lens-annotations:workspace-1:default",
    workspaceId: "workspace-1",
    lensSessionId: "default",
    label: "Lens comments",
    count: 1,
    summary: `${pin}. ${text}`,
    content: `Model text: ${text}`,
    displayContent: `${pin}. ${text}`,
    annotations: [{
      id: annotationId, kind: "element" as const, pin,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      comment: text, createdAt: "2026-07-22T00:00:00.000Z",
    }],
  });
  const batched = comment("annotation-a", 1, "Fix spacing");
  const later = comment("annotation-b", 2, "Fix the footer");
  const screenshot = {
    kind: "image" as const,
    id: getLensCommentImageId({ workspaceId: "workspace-1", lensSessionId: "default", annotationId: "annotation-a" }),
    dataUrl: "data:image/png;base64,batched",
    label: "Fix spacing",
  };
  const draft: PromptDraft = {
    text: "and the footer",
    attachedFilePaths: [],
    attachments: [later],
    promptBatch: [{
      id: "batch-1", createdAt: new Date(0).toISOString(), content: "Look at the header",
      attachedFilePaths: [], attachments: [batched, screenshot],
    }],
  };
  expect(buildPromptDraftContentForSend(draft)).toBe(
    "Look at the header\n\nModel text: Fix spacing\n\nand the footer\n\nModel text: Fix the footer",
  );
  expect(buildPromptDraftDisplayContentForSend(draft)).toBe(
    "Look at the header\n\n1. Fix spacing\n\nand the footer\n\n2. Fix the footer",
  );
  expect(buildPromptDraftDisplayPartsForSend(draft)).toEqual([
    { type: "text", text: "Look at the header" },
    {
      type: "image_context",
      dataUrl: "data:image/png;base64,batched",
      label: "Fix spacing",
      mimeType: "image/png",
      lensFeedback: { workspaceId: "workspace-1", lensSessionId: "default", annotation: batched.annotations[0] },
    },
    { type: "text", text: "and the footer" },
    {
      type: "text",
      text: "Fix the footer",
      lensFeedback: { workspaceId: "workspace-1", lensSessionId: "default", annotation: later.annotations[0] },
    },
  ]);
});

test("shows the saved text of a visual comment whose pins could not be restored", () => {
  // A saved draft keeps the comment text when its structured pins are lost.
  const restored = {
    kind: "lens-annotations" as const,
    id: "lens-annotations:workspace-1:default",
    workspaceId: "workspace-1",
    lensSessionId: "default",
    label: "Lens comments",
    count: 1,
    summary: "1. Fix spacing",
    content: "Model text: Fix spacing",
    displayContent: "1. Fix spacing",
  };
  for (const draft of [
    { text: "Look", attachedFilePaths: [], attachments: [restored] },
    {
      text: "", attachedFilePaths: [], attachments: [],
      promptBatch: [{ id: "batch-1", createdAt: new Date(0).toISOString(), content: "Look", attachedFilePaths: [], attachments: [restored] }],
    },
  ] satisfies PromptDraft[]) {
    expect(buildPromptDraftContentForSend(draft)).toBe("Look\n\nModel text: Fix spacing");
    expect(buildPromptDraftDisplayPartsForSend(draft)).toEqual([
      { type: "text", text: "Look" },
      { type: "text", text: "1. Fix spacing" },
    ]);
  }
});
