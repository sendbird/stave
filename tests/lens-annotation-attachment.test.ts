import { describe, expect, test } from "bun:test";
import type { Attachment } from "@/types/chat";
import type { LensAnnotation } from "@/lib/lens/lens.types";
import { captureLensDraftAnnotation } from "@/components/panes/surfaces/lens/useLensAnnotationSync";
import { useAppStore } from "@/store/app.store";
import { createWorkspaceSessionStateFromAppState } from "@/store/workspace-runtime-state";
import {
  getLensBatchedAnnotations,
  getLensDraftPinFloor,
  isLensDraftPinTaken,
  buildLensAnnotationsAttachment,
  getLensCommentImageId,
  isLensCommentImageAttachment,
  removeLensCommentImageAttachments,
  retainLensAnnotationImages,
  resolveLensAnnotationRemovalTargets,
  shouldIncludeImageAttachmentAsProviderContext,
  upsertLensAnnotationsAttachment,
} from "@/lib/lens/lens-annotation-attachment";

const annotation: LensAnnotation = {
  id: "annotation-1",
  kind: "element",
  pin: 1,
  rect: { x: 32, y: 64, width: 180, height: 44 },
  comment: "Button is cramped",
  createdAt: "2026-06-30T00:00:00.000Z",
  selector: "#hero > button:nth-child(1)",
  tagName: "button",
  review: {
    version: 1,
    page: {
      url: "https://example.com/review",
      title: "Review",
      viewport: { width: 1440, height: 900, devicePixelRatio: 2 },
      scroll: { x: 0, y: 0 },
      documentId: "document-1",
    },
    anchor: {
      selector: "#hero > button:nth-child(1)",
      bounds: { x: 32, y: 64, width: 180, height: 44 },
      element: { tagName: "button", classList: [] },
      attributes: {},
      ancestors: [],
      nearby: [],
      computedStyles: {},
    },
    evidence: {
      screenshot: {
        kind: "clipped",
        bounds: { x: 32, y: 64, width: 180, height: 44 },
      },
      styleEdits: [],
    },
    feedback: {
      comment: "Button is cramped",
      intent: "fix",
      priority: "high",
    },
    trust: "untrusted-page-evidence",
  },
};

const sourceMappingConfig = {
  heuristic: true,
  reactDebugSource: false,
};

test("a pending capture follows its comment into the owning workspace cache", async () => {
  const originalWindow = globalThis.window;
  const originalState = useAppStore.getState();
  const target = { workspaceId: "workspace-1", lensSessionId: "default", taskId: "task-1", annotation };
  const draft = {
    text: "Keep my draft",
    attachedFilePaths: [],
    attachments: [buildLensAnnotationsAttachment({ ...target, annotations: [annotation], sourceMappingConfig })],
  };
  const response = Promise.withResolvers<{ ok: boolean; dataUrl: string; documentId: string }>();
  Object.assign(globalThis, { window: { api: { lens: { screenshot: () => response.promise } } } });
  try {
    useAppStore.setState({
      activeWorkspaceId: target.workspaceId,
      taskWorkspaceIdById: { [target.taskId]: target.workspaceId },
      promptDraftByTask: { [target.taskId]: draft },
    });
    const capture = captureLensDraftAnnotation(target);
    const cached = createWorkspaceSessionStateFromAppState(useAppStore.getState());
    useAppStore.setState({
      activeWorkspaceId: "workspace-2",
      workspaceRuntimeCacheById: { [target.workspaceId]: cached },
      promptDraftByTask: {},
    });
    response.resolve({ ok: true, dataUrl: "data:image/png;base64,AA==", documentId: "document-1" });
    await capture;
    const store = useAppStore.getState();
    expect(store.promptDraftByTask).toEqual({});
    expect(store.workspaceRuntimeCacheById[target.workspaceId]?.promptDraftByTask[target.taskId]).toMatchObject({
      text: draft.text,
      attachments: [
        { kind: "lens-annotations" },
        { kind: "image", id: getLensCommentImageId({ ...target, annotationId: annotation.id }) },
      ],
    });
    // A successful response from the same document cannot recreate a deleted draft attachment.
    store.updatePromptDraft({ taskId: target.taskId, patch: { attachments: [] } });
    await captureLensDraftAnnotation(target);
    expect(useAppStore.getState().workspaceRuntimeCacheById[target.workspaceId]
      ?.promptDraftByTask[target.taskId]?.attachments).toEqual([]);
  } finally {
    useAppStore.setState(originalState, true);
    Object.assign(globalThis, { window: originalWindow });
  }
});

describe("lens annotation attachments", () => {
  test("includes intent and priority in the attachment summary", () => {
    const [attachment] = upsertLensAnnotationsAttachment({
      attachments: [],
      workspaceId: "workspace-1",
      annotations: [annotation],
      sourceMappingConfig,
    });

    expect(attachment?.kind).toBe("lens-annotations");
    if (attachment?.kind === "lens-annotations") {
      expect(attachment.summary).toContain("[fix/high]");
    }
  });

  test("keeps regular image attachments as provider context", () => {
    const attachment: Attachment = {
      kind: "image",
      id: "image:user-upload-1",
      dataUrl: "data:image/png;base64,regular",
      label: "Uploaded image",
    };

    expect(
      shouldIncludeImageAttachmentAsProviderContext(attachment, false),
    ).toBe(true);
  });

  test("gates visual comment screenshots behind the provider context setting", () => {
    const attachment: Attachment = {
      kind: "image",
      id: getLensCommentImageId({
        workspaceId: "workspace-1",
        annotationId: "annotation-1",
      }),
      dataUrl: "data:image/png;base64,lens-comment",
      label: "Visual comment 1",
    };

    expect(
      shouldIncludeImageAttachmentAsProviderContext(attachment, false),
    ).toBe(false);
    expect(
      shouldIncludeImageAttachmentAsProviderContext(attachment, true),
    ).toBe(true);
  });

  test("scopes visual comment screenshots to a lens session", () => {
    const sessionAId = getLensCommentImageId({
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotationId: "annotation-1",
    });
    const sessionBId = getLensCommentImageId({
      workspaceId: "workspace-1",
      lensSessionId: "lens-b",
      annotationId: "annotation-1",
    });
    expect(sessionAId).not.toBe(sessionBId);
    expect(
      isLensCommentImageAttachment(
        {
          kind: "image",
          id: sessionBId,
          dataUrl: "data:image/png;base64,lens-comment",
          label: "Visual comment 1",
        },
        "workspace-1",
        "lens-a",
      ),
    ).toBe(false);
    expect(sessionAId).not.toBe(
      getLensCommentImageId({
        workspaceId: "workspace-1",
        annotationId: "annotation-1",
      }),
    );
  });

  test("removes only the deleted annotation screenshot", () => {
    const firstId = getLensCommentImageId({
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotationId: "annotation-1",
    });
    const secondId = getLensCommentImageId({
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotationId: "annotation-2",
    });
    const attachments: Attachment[] = [
      {
        kind: "image",
        id: firstId,
        dataUrl: "data:image/png;base64,first",
        label: "First",
      },
      {
        kind: "image",
        id: secondId,
        dataUrl: "data:image/png;base64,second",
        label: "Second",
      },
      {
        kind: "image",
        id: "image:user-upload",
        dataUrl: "data:image/png;base64,user",
        label: "User upload",
      },
    ];

    expect(
      removeLensCommentImageAttachments({
        attachments,
        workspaceId: "workspace-1",
        lensSessionId: "lens-a",
        annotationIds: ["annotation-1"],
      }).map((attachment) => attachment.id),
    ).toEqual([secondId, "image:user-upload"]);
  });

  test("upserts one lens session without replacing another", () => {
    const sessionA = upsertLensAnnotationsAttachment({
      attachments: [],
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotations: [annotation],
      sourceMappingConfig,
    });
    const bothSessions = upsertLensAnnotationsAttachment({
      attachments: sessionA,
      workspaceId: "workspace-1",
      lensSessionId: "lens-b",
      annotations: [{ ...annotation, id: "annotation-2" }],
      sourceMappingConfig,
    });

    expect(
      bothSessions
        .filter(
          (attachment) => attachment.kind === "lens-annotations",
        )
        .map((attachment) => attachment.lensSessionId),
    ).toEqual(["lens-a", "lens-b"]);

    expect(
      upsertLensAnnotationsAttachment({
        attachments: bothSessions,
        workspaceId: "workspace-1",
        lensSessionId: "lens-a",
        annotations: [],
        sourceMappingConfig,
      }).filter((attachment) => attachment.kind === "lens-annotations"),
    ).toEqual([bothSessions[1]]);
  });

  test("refreshing identical evidence preserves draft order and attachment references", () => {
    const context = { workspaceId: "workspace-1", lensSessionId: "lens-a", annotations: [annotation], sourceMappingConfig };
    const feedback = buildLensAnnotationsAttachment(context);
    const image: Attachment = { kind: "image", id: "image:user-upload", dataUrl: "data:image/png;base64,fixture", label: "Fixture" };
    const attachments = [feedback, image];
    const refreshed = upsertLensAnnotationsAttachment({ ...context, attachments });
    expect(refreshed[0]).toBe(feedback);
    expect(refreshed[1]).toBe(image);
  });

  test("preserves composer feedback when session annotations refresh", () => {
    const editedAttachment = buildLensAnnotationsAttachment({
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotations: [
        {
          ...annotation,
          review: {
            ...annotation.review,
            feedback: {
              ...annotation.review.feedback,
              intent: "question",
              priority: "low",
            },
          },
        },
      ],
      sourceMappingConfig,
    });
    const refreshedAnnotation = {
      ...annotation,
      rect: { ...annotation.rect, width: 220 },
      review: {
        ...annotation.review,
        anchor: {
          ...annotation.review.anchor,
          bounds: { ...annotation.review.anchor.bounds, width: 220 },
        },
      },
    };

    const refreshed = upsertLensAnnotationsAttachment({
      attachments: [editedAttachment],
      workspaceId: "workspace-1",
      lensSessionId: "lens-a",
      annotations: [
        refreshedAnnotation,
        {
          ...annotation,
          id: "annotation-2",
          pin: 2,
          comment: "Second comment",
          review: {
            ...annotation.review,
            feedback: {
              ...annotation.review.feedback,
              comment: "Second comment",
            },
          },
        },
      ],
      sourceMappingConfig,
    });

    expect(refreshed).toHaveLength(1);
    const [attachment] = refreshed;
    expect(attachment?.kind).toBe("lens-annotations");
    if (attachment?.kind === "lens-annotations") {
      expect(attachment.annotations?.[0]?.rect.width).toBe(220);
      expect(attachment.annotations?.[0]?.review.feedback).toEqual({
        comment: "Button is cramped",
        intent: "question",
        priority: "low",
      });
      expect(attachment.summary).toContain("[question/low]");
      expect(attachment.summary).toContain("[fix/high] Second comment");
    }
  });

  test("limits submit cleanup to the submitted annotation ids and documents", () => {
    const attachments = [
      ...upsertLensAnnotationsAttachment({
        attachments: [],
        workspaceId: "workspace-1",
        lensSessionId: "lens-a",
        annotations: [annotation, { ...annotation, id: "second-pin" }],
        sourceMappingConfig,
      }),
      ...upsertLensAnnotationsAttachment({
        attachments: [],
        workspaceId: "workspace-1",
        lensSessionId: "lens-b",
        annotations: [annotation],
        sourceMappingConfig,
      }),
    ];

    expect(
      resolveLensAnnotationRemovalTargets({
        attachments,
        fallbackWorkspaceId: "workspace-1",
      }),
    ).toEqual([
      { workspaceId: "workspace-1", lensSessionId: "lens-a", annotationId: annotation.id, documentId: annotation.review.page.documentId },
      { workspaceId: "workspace-1", lensSessionId: "lens-a", annotationId: "second-pin", documentId: annotation.review.page.documentId },
      { workspaceId: "workspace-1", lensSessionId: "lens-b", annotationId: annotation.id, documentId: annotation.review.page.documentId },
    ]);
    expect(resolveLensAnnotationRemovalTargets({ attachments: [], fallbackWorkspaceId: "workspace-1" })).toEqual([]);
  });
});

test("preserves draft captures while annotations restore and only prunes orphaned sessions afterward", () => {
  const workspaceId = "workspace-1";
  const image = (id: string): Attachment => ({ kind: "image", id, label: "Fixture", dataUrl: "data:image/png;base64,AA==" });
  const kept = image(getLensCommentImageId({ workspaceId, lensSessionId: "default", annotationId: "kept" }));
  const legacy = image(getLensCommentImageId({ workspaceId, annotationId: "kept" }));
  const orphan = image(getLensCommentImageId({ workspaceId, lensSessionId: "default", annotationId: "removed" }));
  const sibling = image(getLensCommentImageId({ workspaceId, lensSessionId: "other", annotationId: "removed" }));
  const attachments = [kept, legacy, orphan, sibling];
  const args = { attachments, workspaceId, lensSessionId: "default" };

  expect(retainLensAnnotationImages({ ...args, annotationIds: [], restored: false })).toBe(attachments);
  expect(retainLensAnnotationImages({ ...args, annotationIds: ["kept"], restored: true })).toEqual([kept, legacy, sibling]);
  expect(retainLensAnnotationImages({ ...args, annotationIds: [], restored: true })).toEqual([sibling]);
});

test("the draft pin floor covers only one Lens session across task drafts", () => {
  const draft = (lensSessionId: string, pins: number[]) => ({
    attachments: [buildLensAnnotationsAttachment({
      workspaceId: "ws-1",
      lensSessionId,
      annotations: pins.map((pin) => ({ ...annotation, id: `${lensSessionId}-${pin}`, pin })),
      sourceMappingConfig,
    })],
  });
  const drafts = {
    "task-a": draft("default", [1, 4]),
    "task-b": draft("default", [2]),
    "task-c": draft("preview", [9]),
    "task-d": undefined,
  };
  expect(getLensDraftPinFloor(drafts, { workspaceId: "ws-1", lensSessionId: "default" })).toBe(4);
  expect(getLensDraftPinFloor(drafts, { workspaceId: "ws-1", lensSessionId: "preview" })).toBe(9);
  expect(getLensDraftPinFloor(drafts, { workspaceId: "ws-2", lensSessionId: "default" })).toBe(0);
});

test("the draft pin floor and taken pins include comments queued in the prompt batch", () => {
  // Pin 7 was queued in the batch, then the app restarted and the draft is empty.
  const batched = buildLensAnnotationsAttachment({
    workspaceId: "ws-1",
    lensSessionId: "default",
    annotations: [{ ...annotation, id: "batched-7", pin: 7 }],
    sourceMappingConfig,
  });
  const draft = {
    attachments: [],
    promptBatch: [{ attachments: [batched] }],
  };
  const target = { workspaceId: "ws-1", lensSessionId: "default" };
  expect(getLensDraftPinFloor({ "task-a": draft }, target)).toBe(7);
  expect(getLensDraftPinFloor({ "task-a": draft }, { workspaceId: "ws-1", lensSessionId: "preview" })).toBe(0);
  const queued = getLensBatchedAnnotations(draft, target);
  expect(queued.map((entry) => entry.pin)).toEqual([7]);
  expect(isLensDraftPinTaken(queued, { ...annotation, id: "new", pin: 7, review: { ...annotation.review, page: { ...annotation.review.page, documentId: "document-b" } } })).toBe(true);
});

test("a new comment cannot reuse a number its draft already shows", () => {
  // A draft saved before numbers continued across pages can hold pin 1 twice.
  const onPageA = { ...annotation, id: "a-1", pin: 1 };
  const onPageB = { ...annotation, id: "b-1", pin: 1, review: { ...annotation.review, page: { ...annotation.review.page, documentId: "document-b" } } };
  expect(isLensDraftPinTaken([onPageA], onPageB)).toBe(true);
  expect(isLensDraftPinTaken([onPageA], { ...onPageB, pin: 2 })).toBe(false);
  // The same comment arriving again is an update, not a conflict.
  expect(isLensDraftPinTaken([onPageA], onPageA)).toBe(false);
});
