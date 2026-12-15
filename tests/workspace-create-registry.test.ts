import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { toast } from "../src/lib/notifications/toast";
import { buildDeterministicKickoffProposal, classifyKickoffSource, DEFAULT_KICKOFF_SOURCE_CONFIGS } from "../src/lib/workspace-kickoff";
import { describeWorkspacePrCheckoutError, type WorkspacePrCheckoutArgs } from "../src/lib/workspace-pr-checkout";
import { summarizeWorkspaceCreationFailure, useWorkspaceCreationStore } from "../src/store/workspace-creation-progress";

// The host finds a workspace only through the saved repository registry: an
// agent run's lead-task check refuses "The lead task was not found." while the
// registry lacks the workspace. Kickoff starts the first task as soon as
// `createWorkspace` resolves, so creation must save the registry first.

const originalWindow = globalThis.window;
type AppStore = typeof import("../src/store/app.store").useAppStore;
let appStore: AppStore | undefined;
let originalStoreState: ReturnType<AppStore["getState"]> | undefined;
let releaseHeldSave: (() => void) | undefined;
let pendingCreation: Promise<void> | undefined;

type RegistrySave = { repositories: Array<{ workspaces?: Array<{ id: string }>; workspacePathById?: Record<string, string> }> };

function install(args: { holdRegistrySave?: boolean; failRegistrySave?: boolean; toplevel?: string; worktreeList?: string; resolvedRepository?: string; copyFallback?: boolean } = {}) {
  const operations: string[] = [];
  const commands: string[] = [];
  const registrySaves: RegistrySave[] = [];
  let releaseRegistrySave: (() => void) | undefined;
  let registrySavePending = false;
  (globalThis as { window?: unknown }).window = {
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {}, clear: () => {} },
    api: {
      sourceControl: {
        createWorktree: async () => null,
        ...(args.copyFallback ? { seedWorktreeDependencies: async () => { operations.push("seed"); return { status: "fallback" }; } } : {}),
      },
      terminal: {
        runCommand: async ({ command }: { command: string }) => {
          commands.push(command);
          if (command.startsWith("git worktree list") && args.worktreeList !== undefined) return { ok: true, code: 0, stdout: args.worktreeList, stderr: "" };
          if (command === "pwd -P" && args.resolvedRepository) return { ok: true, code: 0, stdout: `${args.resolvedRepository}\n`, stderr: "" };
          if (command.includes("--show-toplevel")) return { ok: true, code: 0, stdout: `${args.toplevel ?? ""}\n`, stderr: "" };
          if (command.includes("--abbrev-ref HEAD")) return { ok: true, code: 0, stdout: "feature/linked\n", stderr: "" };
          return { ok: true, code: 0, stdout: "", stderr: "" };
        },
      },
      persistence: {
        listWorkspaces: async () => ({ ok: true, rows: [] }),
        loadWorkspace: async () => ({ ok: true, snapshot: null }),
        loadWorkspaceShellLite: async () => ({ ok: true, shellLite: null }),
        upsertWorkspace: async () => {
          operations.push("snapshot");
          return { ok: true };
        },
        saveRepositoryRegistry: async (save: RegistrySave) => {
          registrySavePending = true;
          if (args.holdRegistrySave) await new Promise<void>((resolve) => { releaseRegistrySave = resolve; });
          if (args.failRegistrySave) return { ok: false };
          registrySaves.push(save);
          operations.push("registry");
          return { ok: true };
        },
      },
    },
  } as unknown;
  releaseHeldSave = () => releaseRegistrySave?.();
  return {
    operations,
    commands,
    registrySaves,
    isRegistrySavePending: () => registrySavePending,
    releaseRegistrySave: () => releaseRegistrySave?.(),
  };
}

/** Fails with a named reason instead of hanging until the test timeout. */
async function waitUntil(condition: () => boolean, label: string, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + label);
    await Bun.sleep(1);
  }
}

test("a dependency-copy fallback runs setup and clears the preparation state", async () => {
  const { commands } = install({ copyFallback: true });
  const store = await seedRepository();
  const result = await store.getState().createWorkspace({ mode: "clean", name: "fallback", initCommand: "bun install" });
  expect(result).toMatchObject({ ok: true, noticeLevel: "warning" });
  expect(result.message).toContain("Dependency copy skipped");
  expect(commands).toContain("bun install");
  expect(useWorkspaceCreationStore.getState().byId[store.getState().activeWorkspaceId]).toBeUndefined();
});

async function seedRepository() {
  const { useAppStore } = await import("../src/store/app.store");
  appStore = useAppStore;
  originalStoreState ??= useAppStore.getState();
  useAppStore.setState({
    ...useAppStore.getInitialState(),
    repositoryPath: "/tmp/stave-project",
    repositoryName: "stave-project",
    defaultBranch: "main",
    recentRepositories: [{
      repositoryPath: "/tmp/stave-project",
      repositoryName: "stave-project",
      lastOpenedAt: "2026-10-01T00:00:00.000Z",
      defaultBranch: "main",
      workspaces: [],
      activeWorkspaceId: "",
      workspaceBranchById: {},
      workspacePathById: {},
      workspaceDefaultById: {},
    }],
    workspaces: [],
    activeWorkspaceId: "",
    workspaceBranchById: {},
    workspacePathById: {},
    workspaceDefaultById: {},
    repositoryFiles: [],
  });
  return useAppStore;
}

const registryHas = (save: RegistrySave | undefined, workspaceId: string) =>
  Boolean(save?.repositories.some((repository) => repository.workspaces?.some((workspace) => workspace.id === workspaceId)));

afterEach(async () => {
  // Never leave a held save, a running creation or this file's repository
  // state to later files: release the save, let creation settle, then restore.
  releaseHeldSave?.();
  releaseHeldSave = undefined;
  await pendingCreation;
  pendingCreation = undefined;
  useWorkspaceCreationStore.setState({ byId: {} });
  if (appStore && originalStoreState) appStore.setState(originalStoreState, true);
  (globalThis as { window?: unknown }).window = originalWindow;
});

describe("a created workspace is registered before creation resolves", () => {
  test("createWorkspace waits for the registry save that lists the new workspace", async () => {
    const harness = install({ holdRegistrySave: true });
    const store = await seedRepository();
    let resolved = false;
    const creating = store.getState().createWorkspace({ name: "feature/kickoff-agent", mode: "branch", fromBranch: "main" })
      .finally(() => { resolved = true; });
    // Handled at once so an early assertion failure leaves no unhandled rejection.
    pendingCreation = creating.then(() => undefined, () => undefined);
    // Without the registry save, creation resolves first: fail on that, not on a timeout.
    await waitUntil(() => harness.isRegistrySavePending() || resolved, "the registry save or creation to finish");
    expect(harness.isRegistrySavePending()).toBe(true);
    await Bun.sleep(5);
    expect(resolved).toBe(false);
    harness.releaseRegistrySave();
    const result = await creating;
    expect(result).toMatchObject({ ok: true });
    expect(harness.operations).toEqual(["snapshot", "registry"]);
    const saved = harness.registrySaves[0];
    expect(registryHas(saved, result.workspaceId!)).toBe(true);
    const repository = saved?.repositories.find((entry) => entry.workspaces?.some((workspace) => workspace.id === result.workspaceId));
    expect(repository?.workspacePathById?.[result.workspaceId!]).toBe(store.getState().workspacePathById[result.workspaceId!]);
  });

  test("keeps the active workspace until preparation finishes", async () => {
    const harness = install();
    const store = await seedRepository();
    let release!: () => void;
    const checkout = new Promise<void>((resolve) => { release = resolve; });
    window.api.sourceControl!.createWorktree = async () => { await checkout; return null; };
    let workspaceId = "";
    let currentTaskId = "";
    const creating = store.getState().createWorkspace({
      name: "feature/staged", mode: "clean",
      initialPromptDraft: { text: "Check changes", attachedFilePaths: [], attachments: [] },
      onWorkspacePreparing: (id) => { workspaceId = id; },
      onWorkspaceReady: (id) => {
        expect(store.getState().activeWorkspaceId).toBe(id);
        currentTaskId = store.getState().activeTaskId;
      },
    });
    pendingCreation = creating.then(() => undefined, () => undefined);
    try {
      await waitUntil(() => !!workspaceId, "the pending workspace and task");
      expect(store.getState().activeWorkspaceId).toBe("");
      expect(store.getState().workspaces).toEqual([]);
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]?.prompt).toBe("Check changes");
      await store.getState().flushRepositoryRegistry();
      expect(registryHas(harness.registrySaves.at(-1), workspaceId)).toBe(false);
      release();
      const result = await creating;
      expect(currentTaskId).toBeTruthy();
      expect(result).toMatchObject({ ok: true, workspaceId, taskId: currentTaskId });
      expect(store.getState().promptDraftByTask[currentTaskId]?.text).toBe("Check changes");
      expect(registryHas(harness.registrySaves.at(-1), workspaceId)).toBe(true);
    } finally {
      release();
    }
  });

  test("background Kickoff sends its first turn through the bridge after the user leaves", async () => {
    install();
    const store = await seedRepository();
    let release!: () => void;
    const checkout = new Promise<void>((resolve) => { release = resolve; });
    window.api.sourceControl!.createWorktree = async () => {
      await checkout;
      return null;
    };
    const turns: Array<{ workspaceId?: string; taskId?: string; cwd?: string }> = [];
    window.api.provider = {
      streamTurn: ({ workspaceId, taskId, cwd }) => {
        if (taskId) turns.push({ workspaceId, taskId, cwd });
        return [{ type: "text", text: "Background task result" }, { type: "done" }];
      },
    };
    const proposal = buildDeterministicKickoffProposal({
      classification: classifyKickoffSource({
        input: "Review account flow",
        configs: DEFAULT_KICKOFF_SOURCE_CONFIGS,
      }),
    });
    const creating = store.getState().kickoffWorkspace({
      proposal,
      startFirstTask: true,
      firstTaskProvider: "codex",
      background: true,
    });
    pendingCreation = creating.then(() => undefined, () => undefined);
    store.setState({
      repositoryPath: "/tmp/other-project",
      activeWorkspaceId: "elsewhere",
    });
    release();
    const result = await creating;
    expect(result).toMatchObject({ ok: true, startup: "started" });
    const { workspaceId, taskId } = result;
    await waitUntil(() => store.getState().workspaceRuntimeCacheById[workspaceId!]
      ?.messagesByTask[taskId!]?.at(-1)?.content === "Background task result", "the background turn result");
    const source = store.getState().recentRepositories.find((entry) => entry.repositoryPath === "/tmp/stave-project");
    const cwd = source?.workspacePathById[workspaceId!];
    expect(cwd).toStartWith("/tmp/stave-project/.stave/workspaces/");
    expect(turns).toEqual([{ workspaceId, taskId, cwd }]);
    expect(store.getState().activeWorkspaceId).toBe("elsewhere");
    expect(store.getState().tasks).toEqual([]);

    expect(await store.getState().sendUserMessage({
      taskId: "missing",
      expectedWorkspaceId: workspaceId,
      content: "Do not create a fallback task",
    })).toMatchObject({ status: "blocked" });
    expect(turns).toHaveLength(1);
    expect(store.getState().tasks).toEqual([]);
  });

  test("a first send waits for the user when they moved to another workspace during preparation", async () => {
    install();
    const store = await seedRepository();
    let release!: () => void;
    const checkout = new Promise<void>((resolve) => { release = resolve; });
    window.api.sourceControl!.createWorktree = async () => { await checkout; return null; };
    let workspaceId = "";
    const starts: Array<{ deferSend?: boolean } | undefined> = [];
    const creating = store.getState().createWorkspace({
      name: "feature/deferred", mode: "clean",
      onWorkspacePreparing: (id) => { workspaceId = id; },
      startInitialTask: async (target, options) => {
        starts.push(options);
        return { ok: true, ...target, startup: "blocked", noticeLevel: "warning", message: "deferred" };
      },
    });
    pendingCreation = creating.then(() => undefined, () => undefined);
    try {
      await waitUntil(() => !!workspaceId, "the pending workspace");
      store.setState({ activeWorkspaceId: "elsewhere" });
      release();
      const result = await creating;
      expect(starts).toEqual([{ deferSend: true }]);
      expect(store.getState().activeWorkspaceId).toBe("elsewhere");
      expect(result).toMatchObject({ noticeLevel: "warning", message: "deferred" });
    } finally {
      release();
    }
  });

  test("a retried preparation returns its first task's warning to the retry, since the request already answered", async () => {
    install();
    const store = await seedRepository();
    const runCommand = window.api.terminal!.runCommand;
    let setupRuns = 0;
    window.api.terminal!.runCommand = async (args) => {
      if (args.command !== "bun install") return runCommand(args);
      setupRuns += 1;
      // Progress lines on stdout outnumber the summary's lines; the cause is on stderr.
      return setupRuns === 1
        ? { ok: false, code: 1, stdout: "Resolving\nFetching\nLinking\nBuilding", stderr: "EACCES: permission denied" }
        : { ok: true, code: 0, stdout: "", stderr: "" };
    };
    const warning = spyOn(toast, "warning");
    let workspaceId = "";
    const starts: Array<{ deferSend?: boolean } | undefined> = [];
    try {
      const result = await store.getState().createWorkspace({
        name: "feature/retried", mode: "clean", initCommand: "bun install",
        onWorkspacePreparing: (id) => { workspaceId = id; },
        startInitialTask: async (target, options) => {
          starts.push(options);
          return { ok: true, ...target, startup: "blocked", noticeLevel: "warning", message: "deferred" };
        },
      });
      expect(result.ok).toBe(false);
      const setup = useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.setup;
      expect(setup?.status).toBe("failed");
      expect(setup?.detail?.trim().split("\n").at(-1)).toBe("EACCES: permission denied");
      // The collapsed row and the backgrounded failure name the error, not the first progress line.
      expect(summarizeWorkspaceCreationFailure(setup!)).toBe("The post-create command failed: bun install. EACCES: permission denied");
      expect(warning).not.toHaveBeenCalled();

      store.setState({ activeWorkspaceId: "elsewhere" });
      const outcome = await setup?.retry?.();
      expect(starts).toEqual([{ deferSend: true }]);
      // The original request already answered; the retry carries the warning to whoever retried.
      expect(outcome).toMatchObject({ workspaceId, noticeLevel: "warning", message: "deferred" });
      expect(warning).not.toHaveBeenCalled();
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]).toBeUndefined();
      expect(setupRuns).toBe(2);
    } finally {
      warning.mockRestore();
    }
  });

  test("a failed step without a reason is summarized by its error line, else its first line", () => {
    expect(summarizeWorkspaceCreationFailure({ detail: "\nconnection reset\nhint: retry" })).toBe("connection reset");
    expect(summarizeWorkspaceCreationFailure({ detail: "Preparing worktree (new branch 'x')\nfatal: cannot lock ref" })).toBe("fatal: cannot lock ref");
    expect(summarizeWorkspaceCreationFailure({ detail: "Resolving\nfailed", reason: "named" })).toBe("named");
  });

  test("a first task's warning without a retry is left to the caller", async () => {
    install();
    const store = await seedRepository();
    const warning = spyOn(toast, "warning");
    try {
      const result = await store.getState().createWorkspace({
        name: "feature/direct", mode: "clean",
        startInitialTask: async (target) => ({ ok: true, ...target, startup: "unknown", noticeLevel: "warning", message: "unconfirmed" }),
      });
      expect(result).toMatchObject({ noticeLevel: "warning", message: "unconfirmed" });
      expect(warning).not.toHaveBeenCalled();
    } finally {
      warning.mockRestore();
    }
  });

  test("a second creation of a branch still being prepared is refused and leaves the first intact", async () => {
    install();
    const store = await seedRepository();
    let release!: () => void;
    const checkout = new Promise<void>((resolve) => { release = resolve; });
    window.api.sourceControl!.createWorktree = async () => { await checkout; return null; };
    let workspaceId = "";
    const first = store.getState().createWorkspace({
      name: "feature/twice", mode: "clean",
      onWorkspacePreparing: (id) => { workspaceId = id; },
    });
    pendingCreation = first.then(() => undefined, () => undefined);
    try {
      await waitUntil(() => !!workspaceId, "the first preparation");
      const before = useWorkspaceCreationStore.getState().byId[workspaceId];
      const second = await store.getState().createWorkspace({
        name: "feature/twice", mode: "clean", onWorkspacePreparing: () => {},
      });
      expect(second.ok).toBe(false);
      expect(second.message).toContain("still being prepared");
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]).toBe(before);
      release();
      expect(await first).toMatchObject({ ok: true, workspaceId });
    } finally {
      release();
    }
  });

  test("PR checkout runs as the worktree step and retries in the same workspace", async () => {
    const harness = install();
    const store = await seedRepository();
    const sourceControl = window.api.sourceControl!;
    const checkouts: WorkspacePrCheckoutArgs[] = [];
    const failure = { ok: false, code: "fetchFailed", detail: "connection reset" } as const;
    sourceControl.createWorktree = async () => { throw new Error("Expected PR checkout"); };
    sourceControl.seedWorktreeDependencies = async () => { throw new Error("Unexpected PR dependency copy"); };
    let workspaceId = "";
    let taskId = "";
    const readProgress = () => useWorkspaceCreationStore.getState().byId[workspaceId];
    sourceControl.checkoutWorkspacePr = async (args) => {
      checkouts.push(args);
      expect(workspaceId).toMatch(/^worktree:/);
      expect(store.getState().activeWorkspaceId).toBe("");
      expect(readProgress()).toMatchObject({
        prompt: "Review changes",
        steps: { worktree: { status: "running" }, copy: { status: "waiting" } },
      });
      if (checkouts.length === 1) return failure;
      return {
        ok: true, branch: "feature/from-pr", base: "main", fork: true,
        url: "https://github.com/example/project/pull/123", title: "Review changes",
      };
    };

    const stagesAtStartup: string[] = [];
    const result = await store.getState().createWorkspace({
      name: "", mode: "pr", prReference: "#123", fromBranch: "origin/main",
      initCommand: "bun install", useRootNodeModulesSymlink: true,
      initialPromptDraft: { text: "Review changes", attachedFilePaths: [], attachments: [] },
      onWorkspacePreparing: (id) => { workspaceId = id; },
      onWorkspaceReady: (id) => {
        expect(store.getState().activeWorkspaceId).toBe(id);
        expect(store.getState().activeTaskId).toBe(taskId);
        expect(store.getState().promptDraftByTask[taskId]?.text).toBe("Review changes");
      },
      startInitialTask: async (target) => {
        expect(target).toEqual({ workspaceId, taskId });
        const steps = readProgress()?.steps;
        stagesAtStartup.push(steps?.worktree.status ?? "", steps?.copy.status ?? "", steps?.setup.status ?? "");
        return { ok: true, startup: "started", ...target };
      },
    });
    taskId = result.taskId!;
    const message = describeWorkspacePrCheckoutError(failure);
    expect(result).toEqual({ ok: false, workspaceId, taskId, message });
    expect(checkouts).toEqual([{
      cwd: "/tmp/stave-project",
      path: expect.stringMatching(/^\/tmp\/stave-project\/\.stave\/workspaces\/pr-123--/),
      reference: "#123",
      branch: undefined,
    }]);
    expect(readProgress()?.steps.worktree).toMatchObject({ status: "failed", detail: message });
    expect(readProgress()?.steps.setup.status).toBe("waiting");
    expect(harness.operations).toEqual([]);
    expect(stagesAtStartup).toEqual([]);

    const retry = readProgress()?.steps.worktree.retry;
    expect(retry).toBeDefined();
    await retry?.();
    expect(checkouts).toEqual([checkouts[0], checkouts[0]]);
    expect(stagesAtStartup).toEqual(["complete", "skipped", "skipped"]);
    expect(readProgress()).toBeUndefined();
    expect(store.getState().workspaces).toEqual([expect.objectContaining({ id: workspaceId, name: "feature/from-pr" })]);
    expect(store.getState().workspaceBranchById[workspaceId]).toBe("feature/from-pr");
    expect(store.getState().workspaceInformation.linkedPullRequests).toEqual([
      expect.objectContaining({ url: "https://github.com/example/project/pull/123", title: "Review changes" }),
    ]);
    expect(harness.operations).toEqual(["snapshot", "registry"]);
    expect(registryHas(harness.registrySaves.at(-1), workspaceId)).toBe(true);
    expect(harness.commands).toEqual([]);
  });

  test("a failed registry save keeps the created workspace", async () => {
    install({ failRegistrySave: true });
    const store = await seedRepository();
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await store.getState().createWorkspace({ name: "feature/registry-down", mode: "branch", fromBranch: "main" });
      expect(result).toMatchObject({ ok: true });
      expect(store.getState().activeWorkspaceId).toBe(result.workspaceId!);
    } finally {
      console.error = originalError;
    }
  });

  test("a failed registry save holds the first task unsent until a retry saves it, then starts it once", async () => {
    const options = { failRegistrySave: true };
    const harness = install(options);
    const store = await seedRepository();
    let worktrees = 0;
    window.api.sourceControl!.createWorktree = async () => { worktrees += 1; return null; };
    const starts: Array<{ workspaceId: string; taskId: string }> = [];
    let workspaceId = "";
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await store.getState().createWorkspace({
        name: "feature/registry-held", mode: "clean",
        onWorkspacePreparing: (id) => { workspaceId = id; },
        startInitialTask: async (target) => {
          starts.push(target);
          return { ok: true, ...target, startup: "started" };
        },
      });
      // Creation answers with the hold, and nothing was sent.
      expect(result).toMatchObject({ ok: false, workspaceId });
      expect(starts).toEqual([]);
      const task = useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task;
      expect(task?.status).toBe("failed");
      expect(task?.reason).toContain("first task is on hold");
      expect(task?.retry).toBeDefined();
      // A retry that fails to save again keeps it held, still unsent.
      await task?.retry?.();
      expect(starts).toEqual([]);
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task.status).toBe("failed");
      // Once the save works, the same task starts exactly once, in the same worktree.
      options.failRegistrySave = false;
      await useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task.retry?.();
      expect(starts).toEqual([{ workspaceId, taskId: result.taskId! }]);
      expect(worktrees).toBe(1);
      expect(registryHas(harness.registrySaves.at(-1), workspaceId)).toBe(true);
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]).toBeUndefined();
    } finally {
      console.error = originalError;
    }
  });

  test("Kickoff after a failed registry save sends its first turn once, from the original task, after the retry", async () => {
    const options = { failRegistrySave: true };
    install(options);
    const store = await seedRepository();
    let worktrees = 0;
    window.api.sourceControl!.createWorktree = async () => { worktrees += 1; return null; };
    const turns: Array<{ workspaceId?: string; taskId?: string }> = [];
    window.api.provider = {
      streamTurn: ({ workspaceId, taskId }) => {
        if (taskId) turns.push({ workspaceId, taskId });
        return [{ type: "text", text: "First task result" }, { type: "done" }];
      },
    };
    let workspaceId = "";
    const proposal = buildDeterministicKickoffProposal({
      classification: classifyKickoffSource({ input: "Review account flow", configs: DEFAULT_KICKOFF_SOURCE_CONFIGS }),
    });
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await store.getState().kickoffWorkspace({
        proposal, startFirstTask: true, firstTaskProvider: "codex", background: true,
        onWorkspacePreparing: (id) => { workspaceId = id; },
      });
      expect(result.ok).toBe(false);
      expect(turns).toEqual([]);
      const taskId = result.taskId!;
      options.failRegistrySave = false;
      await useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task.retry?.();
      await waitUntil(() => turns.length > 0, "the first turn");
      await Bun.sleep(5);
      expect(turns).toEqual([{ workspaceId, taskId }]);
      expect(worktrees).toBe(1);
    } finally {
      console.error = originalError;
    }
  });

  test("a retry that saves the registry but whose first run is blocked answers with the warning, once", async () => {
    const options = { failRegistrySave: true };
    install(options);
    const store = await seedRepository();
    const starts: unknown[] = [];
    let workspaceId = "";
    const warning = spyOn(toast, "warning");
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await store.getState().createWorkspace({
        name: "feature/registry-blocked", mode: "clean",
        onWorkspacePreparing: (id) => { workspaceId = id; },
        startInitialTask: async (target) => {
          starts.push(target);
          return { ok: true, ...target, startup: "blocked", noticeLevel: "warning", message: "Account limit reached" };
        },
      });
      expect(result.ok).toBe(false);
      options.failRegistrySave = false;
      const outcome = await useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task.retry?.();
      // The retry's caller reports the blocked first run; nothing reads as a plain success.
      expect(outcome).toMatchObject({
        workspaceId, taskId: result.taskId, noticeLevel: "warning", message: "Account limit reached",
      });
      expect(warning).not.toHaveBeenCalled();
      expect(starts).toHaveLength(1);
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]).toBeUndefined();
    } finally {
      console.error = originalError;
      warning.mockRestore();
    }
  });

  test("a held first task that started meanwhile is not sent again by the retry", async () => {
    const options = { failRegistrySave: true };
    install(options);
    const store = await seedRepository();
    const starts: unknown[] = [];
    let workspaceId = "";
    const originalError = console.error;
    console.error = () => {};
    try {
      const result = await store.getState().createWorkspace({
        name: "feature/registry-started", mode: "clean",
        onWorkspacePreparing: (id) => { workspaceId = id; },
        startInitialTask: async (target) => { starts.push(target); return { ok: true, ...target, startup: "started" }; },
      });
      expect(result.ok).toBe(false);
      // The user sent the prompt themselves while the first task was held.
      const taskId = result.taskId!;
      store.setState((state) => state.activeWorkspaceId === workspaceId
        ? { activeTurnIdsByTask: { ...state.activeTurnIdsByTask, [taskId]: "turn-manual" } }
        : state);
      expect(store.getState().activeWorkspaceId).toBe(workspaceId);
      options.failRegistrySave = false;
      await useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task.retry?.();
      expect(starts).toEqual([]);
      expect(useWorkspaceCreationStore.getState().byId[workspaceId]).toBeUndefined();
    } finally {
      console.error = originalError;
    }
  });

  test("a first task whose send may have gone is never offered a retry", async () => {
    install();
    const store = await seedRepository();
    let workspaceId = "";
    const result = await store.getState().createWorkspace({
      name: "feature/send-threw", mode: "clean",
      onWorkspacePreparing: (id) => { workspaceId = id; },
      startInitialTask: async () => { throw new Error("bridge dropped"); },
    });
    expect(result.ok).toBe(false);
    expect(useWorkspaceCreationStore.getState().byId[workspaceId]?.steps.task).toMatchObject({ status: "failed", retry: undefined });
  });

  test("linking a worktree in the background preserves the current workspace", async () => {
    const worktreePath = "/tmp/stave-project/.stave/workspaces/feature-linked";
    const harness = install({ toplevel: worktreePath });
    const store = await seedRepository();
    store.setState({ activeWorkspaceId: "current" });

    const result = await store.getState().importWorkspaceFromWorktree({ worktreePath, background: true });

    expect(result.ok).toBe(true);
    expect(result.workspaceId).toBeString();
    expect(store.getState().activeWorkspaceId).toBe("current");
    expect(store.getState().workspaceBranchById[result.workspaceId!]).toBe("feature/linked");
    expect(registryHas(harness.registrySaves[0], result.workspaceId!)).toBe(true);
  });

  test("importWorkspaceFromWorktree saves the registry with the linked workspace", async () => {
    const harness = install({ toplevel: "/tmp/stave-project/.stave/workspaces/feature-linked" });
    const store = await seedRepository();
    const result = await store.getState().importWorkspaceFromWorktree({ worktreePath: "/tmp/stave-project/.stave/workspaces/feature-linked" });
    expect(result).toMatchObject({ ok: true });
    const workspaceId = store.getState().activeWorkspaceId;
    expect(harness.operations).toEqual(["snapshot", "registry"]);
    expect(registryHas(harness.registrySaves[0], workspaceId)).toBe(true);
  });
});

describe("importWorkspaceFromWorktree judges a worktree against the repository's own list", () => {
  const listing = (root: string) => `worktree ${root}\nHEAD a\nbranch refs/heads/main\n\nworktree ${root}/.stave/workspaces/feature-linked\nHEAD b\nbranch refs/heads/feature/linked\n\n`;
  const linkedPaths = (store: AppStore) => store.getState().recentRepositories.find((entry) => entry.repositoryPath === "/tmp/stave-project")?.linkedWorkspacePaths ?? [];

  test("a worktree Git reports through a resolved symbolic link is this repository's own, not external", async () => {
    const harness = install({ toplevel: "/private/tmp/stave-project/.stave/workspaces/feature-linked", worktreeList: listing("/private/tmp/stave-project"), resolvedRepository: "/private/tmp/stave-project" });
    const store = await seedRepository();
    const result = await store.getState().importWorkspaceFromWorktree({ worktreePath: "/tmp/stave-project/.stave/workspaces/feature-linked" });
    expect(result).toMatchObject({ ok: true });
    const workspaceId = store.getState().activeWorkspaceId;
    expect(store.getState().workspacePathById[workspaceId]).toBe("/tmp/stave-project/.stave/workspaces/feature-linked");
    expect(linkedPaths(store)).toEqual([]);
    expect(harness.commands.some((command) => command.startsWith("ln -sfn"))).toBe(false);
  });

  test("matching paths keep the plain comparison, and an unlisted checkout stays external", async () => {
    install({ toplevel: "/tmp/stave-project/.stave/workspaces/feature-linked", worktreeList: listing("/tmp/stave-project") });
    let store = await seedRepository();
    await store.getState().importWorkspaceFromWorktree({ worktreePath: "/tmp/stave-project/.stave/workspaces/feature-linked" });
    expect(store.getState().workspacePathById[store.getState().activeWorkspaceId]).toBe("/tmp/stave-project/.stave/workspaces/feature-linked");
    expect(linkedPaths(store)).toEqual([]);

    install({ toplevel: "/elsewhere/checkout", worktreeList: listing("/tmp/stave-project") });
    store = await seedRepository();
    await store.getState().importWorkspaceFromWorktree({ worktreePath: "/elsewhere/checkout" });
    expect(store.getState().workspacePathById[store.getState().activeWorkspaceId]).toBe("/elsewhere/checkout");
    expect(linkedPaths(store)).toEqual(["/elsewhere/checkout"]);
  });

  test("a workspace saved under Git's resolved path is reused, not registered again", async () => {
    install({ toplevel: "/private/tmp/stave-project/.stave/workspaces/feature-linked", worktreeList: listing("/private/tmp/stave-project"), resolvedRepository: "/private/tmp/stave-project" });
    const store = await seedRepository();
    const saved = "/private/tmp/stave-project/.stave/workspaces/feature-linked";
    store.setState({ workspaces: [{ id: "existing", name: "feature-linked", updatedAt: "2026-10-01T00:00:00.000Z" }] as never,
      workspacePathById: { existing: saved }, workspaceBranchById: { existing: "feature/linked" } });
    const result = await store.getState().importWorkspaceFromWorktree({ worktreePath: "/tmp/stave-project/.stave/workspaces/feature-linked" });
    expect(result).toMatchObject({ ok: true });
    expect(store.getState().workspaces.map((workspace) => workspace.id)).toEqual(["existing"]);
    expect(store.getState().activeWorkspaceId).toBe("existing");
    expect(store.getState().workspacePathById).toEqual({ existing: saved });
  });

  test("the repository root reached through its resolved path is refused", async () => {
    install({ toplevel: "/private/tmp/stave-project", worktreeList: listing("/private/tmp/stave-project"), resolvedRepository: "/private/tmp/stave-project" });
    const store = await seedRepository();
    const result = await store.getState().importWorkspaceFromWorktree({ worktreePath: "/private/tmp/stave-project" });
    expect(result.ok).toBe(false);
  });
});

test("copy overlaps registration but setup waits for registration", async () => {
  const harness = install({ holdRegistrySave: true, copyFallback: true });
  const store = await seedRepository();
  const creating = store.getState().createWorkspace({ mode: "clean", name: "overlap", initCommand: "bun install" });
  pendingCreation = creating.then(() => undefined, () => undefined);
  await waitUntil(() => harness.operations.includes("seed"), "copy before registry acknowledgement");
  expect(harness.isRegistrySavePending()).toBe(true);
  expect(harness.commands).not.toContain("bun install");
  harness.releaseRegistrySave();
  expect((await creating).ok).toBe(true);
  expect(harness.commands).toContain("bun install");
});
