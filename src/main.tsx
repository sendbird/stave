// Keep first: it shows the recovery screen if any module below fails to load.
import "@/components/system/renderer-recovery/install-renderer-recovery";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@/i18n";
import "@/lib/renderer-recovery/recovery-i18n";
import App from "@/App";
import "@/components/aui/styles.css";
import "@/globals.css";
import { StaveDesignProvider } from "@/components/system/StaveDesignProvider";
import { RendererRecoveryRoot } from "@/components/system/renderer-recovery/RendererRecovery";
import { installDevApiBridge } from "@/lib/dev-bridge";
import { markRendererStarted } from "@/lib/renderer-recovery/renderer-recovery";

installDevApiBridge();
// Start-up is over: every module above evaluated. Later failures reach the
// error boundary around the app instead.
markRendererStarted();

/*
 * Dev-only preview routes. A preview is rendered *instead of* `<App />`, so none
 * of App's workspace bootstrap effects run and `bun run dev` alone is enough to
 * open one. Mirrors the `?staveProfileRenders=1` precedent in
 * src/lib/render-profiler.tsx. `import.meta.env.DEV` is statically false in
 * production builds, so the whole branch — and the preview chunk — drops out.
 */
function resolveDevPreview(): string | null {
  if (typeof window === "undefined") {
    return null;
  }
  return (
    new URLSearchParams(window.location.search).get("stavePreview") ??
    (import.meta.env.VITE_STAVE_PREVIEW as string | undefined) ??
    null
  );
}

const rootElement = document.getElementById("root")!;
const root = createRoot(rootElement);
const preview = import.meta.env.DEV ? resolveDevPreview() : null;
if (preview) {
  // The app shell clips html, body and #root; preview pages are documents and scroll.
  rootElement.style.overflowY = "auto";
}

if (preview === "agent-progress") {
  void import("@/dev/agent-progress-preview").then(({ AgentProgressPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><AgentProgressPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "bell-answers") {
  void import("@/dev/bell-answers-preview").then(({ BellAnswersPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><BellAnswersPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "restart-notifications") {
  void import("@/dev/restart-notifications-preview").then(({ RestartNotificationsPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><RestartNotificationsPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "github-pr-activity") {
  void import("@/dev/github-pr-activity-preview").then(({ GitHubPrActivityPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><GitHubPrActivityPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "question-reply") {
  void import("@/dev/question-reply-preview").then(({ QuestionReplyPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><QuestionReplyPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "message-gallery") {
  void import("@/dev/message-gallery").then(({ MessageGallery }) => {
    root.render(<StrictMode><StaveDesignProvider><MessageGallery /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "transcript-rows") {
  void import("@/dev/transcript-rows-preview").then(({ TranscriptRowsPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><TranscriptRowsPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "kickoff") {
  void import("@/dev/kickoff-preview").then(({ KickoffPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><KickoffPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "resource-manager") {
  void import("@/dev/resource-manager-preview").then(({ ResourceManagerPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><ResourceManagerPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "information-rows") {
  void import("@/dev/information-rows-preview").then(
    ({ InformationRowsPreview }) => {
      root.render(
        <StrictMode>
          <StaveDesignProvider>
            <InformationRowsPreview />
          </StaveDesignProvider>
        </StrictMode>,
      );
    },
  );
} else if (preview === "turn-events") {
  void import("@/dev/turn-event-preview").then(({ TurnEventPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <TurnEventPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "trace-folding") {
  void import("@/dev/trace-folding-preview").then(({ TraceFoldingPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <TraceFoldingPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "aui-regressions") {
  void import("@/dev/aui-regression-preview").then(
    ({ AuiRegressionPreview }) => {
      root.render(
        <StrictMode>
          <StaveDesignProvider>
            <AuiRegressionPreview />
          </StaveDesignProvider>
        </StrictMode>,
      );
    },
  );
} else if (preview === "usage") {
  void import("@/dev/usage-preview").then(({ UsagePreview }) => {
    root.render(<StrictMode><StaveDesignProvider><UsagePreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "activity") {
  void import("@/dev/activity-preview").then(({ ActivityPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><ActivityPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "results") {
  void import("@/dev/results-preview").then(({ ResultsPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <ResultsPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "tars") {
  void import("@/dev/tars-preview").then(({ TarsPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><TarsPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "agents") {
  void import("@/dev/agents-preview").then(({ AgentsPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <AgentsPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "schedules") {
  void import("@/dev/schedules-preview").then(({ SchedulesPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <SchedulesPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "states") {
  void import("@/dev/states-preview").then(({ StatesPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><StatesPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "sidebar-run-states") {
  void import("@/dev/sidebar-run-states-preview").then(({ SidebarRunStatesPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><SidebarRunStatesPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "pane-tab-states") {
  void import("@/dev/pane-tab-states-preview").then(({ PaneTabStatesPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><PaneTabStatesPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "task-panel") {
  void import("@/dev/task-panel-preview").then(({ TaskPanelPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <TaskPanelPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "agent-run") {
  void import("@/dev/agent-run-preview").then(({ AgentRunPreview }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <AgentRunPreview />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "markdown-streaming") {
  void import("@/dev/markdown-streaming-preview").then(({ MarkdownStreamingPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><MarkdownStreamingPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "rich-markdown") {
  void import("@/dev/rich-markdown-preview").then(({ RichMarkdownPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><RichMarkdownPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "structured-views") {
  void import("@/dev/structured-view-preview").then(({ StructuredViewPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><StructuredViewPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "agent-messages") {
  void import("@/dev/agent-preview").then(({ AgentPreviewApp }) => {
    root.render(
      <StrictMode>
        <StaveDesignProvider>
          <AgentPreviewApp />
        </StaveDesignProvider>
      </StrictMode>,
    );
  });
} else if (preview === "review") {
  void import("@/dev/review-preview").then(({ ReviewPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><ReviewPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "lens-review") {
  void import("@/dev/lens-review-preview").then(({ LensReviewPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><LensReviewPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "lens-chrome") {
  void import("@/dev/lens-chrome-preview").then(({ LensChromePreview }) => {
    root.render(<StrictMode><StaveDesignProvider><LensChromePreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "api-connections") {
  void import("@/dev/api-connections-preview").then(({ ApiConnectionsPreview }) => {
    root.render(<StrictMode><StaveDesignProvider><ApiConnectionsPreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "model-auto-tab") {
  void import("@/dev/model-auto-tab-preview").then(
    ({ ModelAutoTabPreview }) => {
      root.render(
        <StrictMode>
          <StaveDesignProvider>
            <ModelAutoTabPreview />
          </StaveDesignProvider>
        </StrictMode>,
      );
    },
  );
} else if (preview === "workspace-pr") {
  void import("@/dev/workspace-pr-preview").then(({ WorkspacePrPreview }) => {
    root.render(<StaveDesignProvider><WorkspacePrPreview /></StaveDesignProvider>);
  });
} else if (preview === "workspace-creation") {
  void import("@/dev/workspace-creation-preview").then(({ WorkspaceCreationPreview }) => {
    root.render(<StaveDesignProvider><WorkspaceCreationPreview /></StaveDesignProvider>);
  });
} else if (preview === "create-pr") {
  void import("@/dev/create-pr-preview").then(({ CreatePrPreview }) => {
    root.render(
      <StaveDesignProvider>
        <CreatePrPreview />
      </StaveDesignProvider>,
    );
  });
} else if (preview === "command-palette") {
  void import("@/dev/command-palette-preview").then(({ CommandPalettePreview }) => {
    root.render(<StrictMode><StaveDesignProvider><CommandPalettePreview /></StaveDesignProvider></StrictMode>);
  });
} else if (preview === "context-progress") {
  void import("@/dev/context-progress-preview").then(({ ContextProgressPreview }) => {
    root.render(<StaveDesignProvider><ContextProgressPreview /></StaveDesignProvider>);
  });
} else if (preview === "reader-sizing") {
  void import("@/dev/reader-sizing-preview").then(({ ReaderSizingPreview }) => {
    root.render(<StaveDesignProvider><ReaderSizingPreview /></StaveDesignProvider>);
  });
} else if (preview === "composer-frame") {
  void import("@/dev/composer-frame-preview").then(
    ({ ComposerFramePreviewApp }) => {
      root.render(
        <StrictMode>
          <StaveDesignProvider>
            <ComposerFramePreviewApp />
          </StaveDesignProvider>
        </StrictMode>,
      );
    },
  );
} else {
  root.render(
    <RendererRecoveryRoot>
      <StrictMode>
        <StaveDesignProvider>
          <App />
        </StaveDesignProvider>
      </StrictMode>
    </RendererRecoveryRoot>,
  );
}
