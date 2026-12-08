import { TopBarOpenPR } from "@/components/layout/TopBarOpenPR";
import { Toaster } from "@/components/ui";
import { applyThemeClass } from "@/lib/themes/apply";
import { useAppStore } from "@/store/app.store";

const workspaceId = "preview-pr";
const workspacePath = "/tmp/stave-project/.stave/workspaces/feature-pr";
const params = new URLSearchParams(window.location.search);
const state = useAppStore.getState();
const simulateSubmission = params.get("submit") === "fail";
let finishPush!: () => void;
const push = new Promise<void>((resolve) => { finishPush = resolve; });
const previewWindow = window as typeof window & { __prHarness?: unknown };

applyThemeClass({ enabled: params.get("theme") !== "light" });

// The direct preview route must never inherit executable dev-bridge methods.
// Playwright provides an explicit in-memory bridge before this module loads.
if (!previewWindow.__prHarness) {
  previewWindow.api = {
    sourceControl: {
      ...(simulateSubmission ? {
        commit: async () => ({ ok: true, code: 0, stdout: "", stderr: "" }),
        createPR: async () => ({ ok: false, stderr: "Preview only" }),
      } : {}),
      getPrStatus: async () => ({ ok: true, pr: null, stderr: "" }),
      getStatus: async () => ({
        ok: true,
        branch: "feature-pr",
        items: [
          { path: "src/a.ts", code: "M" },
          { path: "src/b.ts", code: "M" },
        ],
        hasConflicts: false,
        stderr: "",
      }),
    },
    provider: {},
    terminal: simulateSubmission ? {
      runCommand: async () => {
        await push;
        return { ok: false, code: 1, stdout: "", stderr: "Preview: push failed." };
      },
    } : {},
    scripts: {},
    shell: {},
  } as typeof window.api;
}

useAppStore.setState({
  repositoryPath: "/tmp/stave-project",
  defaultBranch: "main",
  workspaces: [
    {
      id: workspaceId,
      name: "feature-pr",
      updatedAt: "2026-09-24T00:00:00.000Z",
    },
  ],
  activeWorkspaceId: workspaceId,
  workspaceBranchById: { [workspaceId]: "feature-pr" },
  workspacePathById: { [workspaceId]: workspacePath },
  workspaceDefaultById: { [workspaceId]: false },
  workspacePrInfoById: {},
  activeTaskId: undefined,
  tasks: [],
  activeTurnIdsByTask: {},
  settings: {
    ...state.settings,
    auxiliaryInferencePolicy: {
      ...state.settings.auxiliaryInferencePolicy,
      prePrReview: {
        ...state.settings.auxiliaryInferencePolicy.prePrReview,
        enabled: params.get("review") === "1",
      },
    },
    promptPrDescription: "",
    createPrAutoMergeEnabled: false,
  },
});

export function CreatePrPreview() {
  return (
    <main data-testid="create-pr-preview">
      <TopBarOpenPR noDragStyle={{}} />
      {simulateSubmission ? <button type="button" onClick={finishPush}>Finish simulated push</button> : null}
      <Toaster />
    </main>
  );
}
