import { auiStylex } from "./scripts/vite-aui-stylex.mjs";
import { createWorkspaceWatchIgnore } from "./config/workspace-watch";
import { defineConfig } from "electron-vite";
import react from "@vitejs/plugin-react";
import path from "node:path";

const srcAlias = {
  "@": path.resolve(__dirname, "./src"),
};

const mainExternalDeps = [
  "electron",
  // Keep parser source external: the ESM shim scans bundle text for imports.
  "acorn",
  "better-sqlite3",
  "node-pty",
  "@anthropic-ai/claude-agent-sdk",
  "@vscode/ripgrep",
];

const preloadExternalDeps = ["electron"];

export default defineConfig({
  main: {
    resolve: {
      alias: srcAlias,
    },
    build: {
      // Bundle dependencies unless the explicit Rolldown list leaves them external.
      externalizeDeps: false,
      rolldownOptions: {
        external: mainExternalDeps,
        input: {
          index: path.resolve(__dirname, "electron/main.ts"),
          "host-service": path.resolve(__dirname, "electron/host-service.ts"),
          // Standalone stdio proxy — compiled separately so it can be
          // executed by `node` outside the Electron process.
          "stave-mcp-stdio-proxy": path.resolve(
            __dirname,
            "electron/main/stave-mcp-stdio-proxy.ts",
          ),
        },
        output: {
          format: "es",
          entryFileNames: (chunkInfo) =>
            chunkInfo.name === "stave-mcp-stdio-proxy"
              ? "[name].mjs"
              : "[name].js",
        },
      },
    },
  },
  preload: {
    resolve: {
      alias: srcAlias,
    },
    build: {
      // A sandboxed preload can require Electron, but cannot load npm packages.
      externalizeDeps: false,
      rolldownOptions: {
        external: preloadExternalDeps,
        input: {
          index: path.resolve(__dirname, "electron/preload.ts"),
          "lens-guest": path.resolve(
            __dirname,
            "electron/lens-guest-preload.ts",
          ),
        },
        output: {
          format: "cjs",
          entryFileNames: "[name].js",
        },
      },
    },
  },
  renderer: {
    root: ".",
    plugins: [
      auiStylex({
        // Every directory whose modules are AUI. Anything not listed compiles as
        // product, which is the safe default: the product layer is topmost, so a
        // misfiled module loses the ability to be re-themed rather than gaining
        // the ability to outrank a theme.
        auiRoots: [path.resolve(__dirname, "src", "components", "aui")],
        enableMediaQueryOrder: false,
        unstable_moduleResolution: { type: "commonJS", rootDir: __dirname },
        aliases: { "@/*": [path.resolve(__dirname, "src", "*")] },
      }),
      react(),
    ],
    server: {
      host: "127.0.0.1",
      port: 4174,
      strictPort: true,
      watch: {
        ignored: createWorkspaceWatchIgnore(__dirname),
      },
    },
    resolve: {
      // React hooks and editor nodes must share one runtime across dependency trees.
      dedupe: ["react", "react-dom", "lexical"],
      alias: srcAlias,
    },
    // Module workers keep their dynamic imports as chunks (code-block grammars).
    worker: {
      format: "es",
    },
    build: {
      rolldownOptions: {
        input: path.resolve(__dirname, "index.html"),
      },
    },
  },
});
