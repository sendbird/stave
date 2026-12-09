import { afterEach, expect, test } from "bun:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { buildQueuedTurnFromDraft, getDraftFileContexts, getDraftImageContexts, resolveDraftFileContexts } from "../src/store/prompt-draft-context";
import { ChatMessageSchema, WorkspaceSnapshotSchema } from "../src/lib/task-context/schemas";
import { buildOutgoingUserMessage } from "../src/store/chat-state-helpers";
import { buildCanonicalConversationRequest } from "../src/lib/providers/canonical-request";
import { StreamTurnArgsSchema } from "../electron/main/ipc/provider-conversation-schemas";
import { buildAcpNativeImageBlocks, buildClaudeNativeImageBlocks, buildCodexNativeImageItems, collectNativeImageInputs } from "../electron/providers/native-image-input";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const directories: string[] = [];
afterEach(async () => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
  await Promise.all(directories.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

test("queued mixed attachments preserve every image through IPC and native provider inputs", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "stave-attachments-"));
  directories.push(cwd);
  const firstBytes = Buffer.alloc(1024 * 1024 + 1, 1);
  const secondBytes = Buffer.from("second-image");
  await writeFile(path.join(cwd, "first.png"), firstBytes);
  await writeFile(path.join(cwd, "second.png"), secondBytes);
  await writeFile(path.join(cwd, "notes.txt"), "Describe both images.");
  const reads: string[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { fs: {
    readFile: async ({ filePath }: { filePath: string }) => {
      reads.push(filePath);
      return { ok: true, content: await readFile(path.join(cwd, filePath), "utf8") };
    },
  } } } });
  const draft = {
    text: "Compare",
    attachedFilePaths: ["first.png", "notes.txt"],
    attachments: [{ kind: "image" as const, id: "pasted", label: "pasted.png",
      mimeType: "image/png", dataUrl: "data:image/png;base64,dGhpcmQ=" }],
    promptBatch: [{ id: "batch", content: "Also compare", attachedFilePaths: ["second.png"], attachments: [] }],
  };
  const fileContexts = await getDraftFileContexts({
    promptDraft: draft, session: { editorTabs: [] }, workspaceRootPath: cwd,
  });
  expect(reads).toEqual(["notes.txt"]);
  const conversation = buildCanonicalConversationRequest({
    providerId: "codex", history: [], userInput: "Compare",
    fileContexts, imageContexts: getDraftImageContexts({ promptDraft: draft }),
  });
  const payload = StreamTurnArgsSchema.parse({
    providerId: "codex", cwd, prompt: "Compare", conversation, runtimeOptions: {},
  });
  const { inputs } = collectNativeImageInputs({ cwd, conversation: payload.conversation });
  expect(inputs.map((image) => image.label)).toEqual(["first.png", "second.png", "pasted.png"]);
  const codex = buildCodexNativeImageItems(inputs);
  expect(codex).toEqual([
    { type: "localImage", path: path.join(cwd, "first.png"), detail: "original" },
    { type: "localImage", path: path.join(cwd, "second.png"), detail: "original" },
    { type: "image", url: "data:image/png;base64,dGhpcmQ=", detail: "original" },
  ]);
  const expected = [firstBytes.toString("base64"), secondBytes.toString("base64"), "dGhpcmQ="];
  expect((await buildClaudeNativeImageBlocks({ inputs })).blocks.map((block) => block.source.data)).toEqual(expected);
  // Cursor and Kiro share the ACP image boundary.
  expect((await buildAcpNativeImageBlocks({ inputs })).blocks.map((block) => block.data)).toEqual(expected);
});

test("unreadable file attachments fail explicitly instead of sending an incomplete request", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { fs: {
    readFile: async () => ({ ok: false, content: "", stderr: "File is too large to preview." }),
  } } } });
  await expect(getDraftFileContexts({
    promptDraft: { text: "Read", attachedFilePaths: ["large.txt"], attachments: [] },
    session: { editorTabs: [] }, workspaceRootPath: "/tmp/project",
  })).rejects.toThrow("Cannot read attached file large.txt");
});

test("skips stale file paths restored from an older draft", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { fs: {
    readFile: async () => ({ ok: false, content: "", stderr: "File not found." }),
  } } } });
  await expect(getDraftFileContexts({
    promptDraft: { text: "Continue", attachedFilePaths: ["removed.txt"], attachments: [] },
    session: { editorTabs: [] }, workspaceRootPath: "/tmp/project",
  })).resolves.toEqual([]);
});

test("binary and too-large attachments go by path instead of failing the send", async () => {
  const reads: string[] = [];
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { fs: {
    readFile: async ({ filePath }: { filePath: string }) => {
      reads.push(filePath);
      if (filePath === "huge.log") return { ok: false, content: "", tooLarge: true, stderr: "File is too large to preview." };
      return { ok: true, content: "a\u0000b" };
    },
  } } } });
  const contexts = await getDraftFileContexts({
    promptDraft: { text: "Read", attachedFilePaths: ["docs/spec.PDF", "huge.log", "data.unknown"], attachments: [] },
    session: { editorTabs: [] }, workspaceRootPath: "/tmp/project",
  });
  expect(reads).toEqual(["huge.log", "data.unknown"]);
  expect(contexts.map((context) => [context.filePath, context.language])).toEqual([
    ["docs/spec.PDF", "binary"], ["huge.log", "binary"], ["data.unknown", "binary"],
  ]);
});

test("a queued pasted file sends its path and preview through the existing file context contract", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  const filePath = ".stave/attachments/a1b2c3d4/pasted-text.txt";
  const preview = "Worker started\nReading records";
  const draft = {
    text: "",
    attachedFilePaths: [filePath],
    attachments: [{ kind: "file" as const, filePath, pastedText: { preview, sizeBytes: 8192 } }],
  };
  for (const providerId of ["claude-code", "codex", "cursor", "kiro", "opencode"] as const) {
    const queued = buildQueuedTurnFromDraft({ draft, providerId });
    const restored = WorkspaceSnapshotSchema.shape.promptDraftByTask.parse(JSON.parse(
      JSON.stringify({ task: { ...draft, queuedTurns: [queued] } }),
    )).task!.queuedTurns![0]!;
    const fileContexts = await getDraftFileContexts({
      promptDraft: { text: restored.content, attachedFilePaths: restored.attachedFilePaths, attachments: restored.attachments },
      session: { editorTabs: [] },
    });
    const conversation = buildCanonicalConversationRequest({ providerId, history: [], userInput: "Read", fileContexts });
    const result = StreamTurnArgsSchema.parse({
      providerId, cwd: "/tmp/project", prompt: "Read", conversation, runtimeOptions: {},
    });
    expect(result.conversation?.contextParts).toContainEqual({
      type: "file_context", filePath, language: "plaintext", content: preview,
      instruction: "This is a preview of pasted text. Read the workspace file for the complete text.",
    });
  }
});

test("an immediate send records content, path and excluded per file, matching the request", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: { api: { fs: {
    readFile: async ({ filePath }: { filePath: string }) => {
      if (filePath === "notes.md") return { ok: true, content: "# Notes" };
      if (filePath === "large.md") return { ok: false, content: "", tooLarge: true, stderr: "File is too large to preview." };
      return { ok: false, content: "", stderr: "File not found." };
    },
  } } } });
  const { fileContexts, delivery } = await resolveDraftFileContexts({
    promptDraft: { text: "Review", attachedFilePaths: ["notes.md", "large.md", "missing.md", "shot.png"], attachments: [] },
    session: { editorTabs: [] }, workspaceRootPath: "/tmp/project",
  });
  expect(delivery).toEqual([
    { filePath: "notes.md", delivery: "content" },
    { filePath: "large.md", delivery: "path", reason: "too-large" },
    { filePath: "missing.md", delivery: "excluded", reason: "missing" },
    { filePath: "shot.png", delivery: "path", reason: "image" },
  ]);
  // The request carries exactly the files not marked excluded.
  const conversation = buildCanonicalConversationRequest({ providerId: "claude-code", history: [], userInput: "Review", fileContexts });
  const requestFiles = conversation.contextParts
    ?.flatMap((part) => part.type === "file_context" ? [[part.filePath, part.content === "# Notes" ? "content" : "path"]] : []);
  expect(requestFiles).toEqual(delivery
    .filter((record) => record.delivery !== "excluded")
    .map((record) => [record.filePath, record.delivery]));
  // The sent row keeps the record through persistence.
  const message = buildOutgoingUserMessage({ id: "m-1", content: "Review", fileContexts, attachmentDelivery: delivery });
  expect(ChatMessageSchema.parse(JSON.parse(JSON.stringify(message))).attachmentDelivery).toEqual(delivery);
  // An earlier row without a record, or a malformed one, decodes with none.
  expect(ChatMessageSchema.parse({ ...message, attachmentDelivery: undefined }).attachmentDelivery).toBeUndefined();
  expect(ChatMessageSchema.parse({ ...message, attachmentDelivery: [{ filePath: "x", delivery: "lost" }] }).attachmentDelivery).toBeUndefined();
});

test("supplied file contexts are not draft attachments and get no delivery record", async () => {
  Object.defineProperty(globalThis, "window", { configurable: true, value: {} });
  const { delivery } = await resolveDraftFileContexts({
    promptDraft: { text: "Use", attachedFilePaths: ["a.ts"], attachments: [] },
    session: { editorTabs: [] },
    fileContexts: [{ filePath: "a.ts", content: "x", language: "typescript" }],
  });
  expect(delivery).toEqual([]);
});
