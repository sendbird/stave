import { TopBar } from "@/components/layout/TopBar";
import { TopBarOpenPR } from "@/components/layout/TopBarOpenPR";
import { Toaster } from "@/components/ui";
import { applyAppLocale } from "@/i18n";
import { applyThemeClass, applyUiDensity } from "@/lib/themes/apply";
import { useAppStore } from "@/store/app.store";

const workspaceId = "preview-pr";
const workspacePath = "/tmp/stave-project/.stave/workspaces/feature-pr";
const params = new URLSearchParams(window.location.search);
const state = useAppStore.getState();
const showTopBar = params.get("topbar") === "1";
const simulateSubmission = params.get("submit") === "fail";
let finishPush!: () => void;
const push = new Promise<void>((resolve) => { finishPush = resolve; });
const previewWindow = window as typeof window & { __prHarness?: unknown };

applyThemeClass({ enabled: params.get("theme") !== "light" });
applyUiDensity({ density: params.get("density") === "compact" ? "compact" : "regular" });

// The direct preview route must never inherit executable dev-bridge methods.
// Playwright provides an explicit in-memory bridge before this module loads.
if (!previewWindow.__prHarness) {
  let headOid = "a".repeat(40);
  previewWindow.api = {
    sourceControl: {
      ...(simulateSubmission ? {
        commit: async () => {
          headOid = "b".repeat(40);
          return { ok: true, code: 0, stdout: "", stderr: "", commitOid: headOid };
        },
        createPR: async () => ({ ok: false, stderr: "Preview only" }),
      } : {}),
      getPrStatus: async () => ({
        ok: true,
        pr: showTopBar ? {
          number: 42,
          title: "Update workspace controls",
          state: "MERGED",
          isDraft: false,
          url: "https://github.com/example/repo/pull/42",
          reviewDecision: null,
          mergeable: "UNKNOWN",
          mergeStateStatus: "UNKNOWN",
          checksRollup: "SUCCESS",
          mergedAt: "2026-11-20T05:00:00Z",
          baseRefName: "main",
          headRefName: "feature-pr",
        } : null,
        stderr: "",
      }),
      getStatus: async () => ({
        ok: true,
        branch: "feature-pr",
        source: { headOid, filesDigest: "c".repeat(64) },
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

applyAppLocale(params.get("lang") ?? "en");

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
  const activeWorkspaceId = useAppStore((app) => app.activeWorkspaceId);
  return (
    <main data-testid="create-pr-preview">
      {showTopBar ? <TopBar /> : <TopBarOpenPR key={activeWorkspaceId} noDragStyle={{}} />}
      {simulateSubmission ? <button type="button" onClick={finishPush}>Finish simulated push</button> : null}
      <Toaster />
    </main>
  );
}
