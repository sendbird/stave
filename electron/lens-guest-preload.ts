import { contextBridge, ipcRenderer, webFrame } from "electron";
import {
  LENS_AGENT_PROMPT_CHANNEL,
  type LensAgentPromptResult,
} from "./main/browser/browser-agent-prompt-channel";
import { getLensConsoleGuardScript } from "../src/lib/lens/lens-console-guard";

import {
  installLensSiteTools,
  LENS_SITE_TOOLS_BRIDGE,
  LENS_SITE_TOOLS_ENABLED_CHANNEL,
  LENS_SITE_TOOL_MAX_COUNT,
  LENS_SITE_TOOL_MAX_DESCRIPTION,
  LENS_SITE_TOOL_MAX_JSON_BYTES,
  LENS_SITE_TOOL_MAX_NAME,
  LENS_SITE_TOOL_MAX_SCHEMA_BYTES,
  LENS_SITE_TOOL_TIMEOUT_MS,
} from "../src/lib/lens/lens-site-tools";

// Preloads run before page scripts. Execute in world 0 so the page's own
// console calls are bounded before Electron constructs native console events.
void webFrame
  .executeJavaScriptInIsolatedWorld(0, [{ code: getLensConsoleGuardScript() }])
  .catch(() => undefined);

// Electron replaces window.prompt with a throwing stub. Keep it as the fallback
// and ask main synchronously only for the answer to an agent-owned prompt.
if (process.isMainFrame) {
  const bridgeKey = "__staveLensAgentPrompt";
  contextBridge.exposeInMainWorld(bridgeKey, (message: string, defaultText: string) =>
    ipcRenderer.sendSync(LENS_AGENT_PROMPT_CHANNEL, message, defaultText) as LensAgentPromptResult,
  );
  contextBridge.executeInMainWorld({
    func: (key: string) => {
      const electronPrompt = window.prompt;
      const request = Reflect.get(window, key) as (message: string, defaultText: string) => LensAgentPromptResult;
      window.prompt = (message = "", defaultText = "") => {
        const answer = request(String(message), String(defaultText));
        return answer?.handled ? answer.value : electronPrompt(message, defaultText);
      };
    },
    args: [bridgeKey],
  });
}

if (
  process.isMainFrame &&
  ipcRenderer.sendSync(LENS_SITE_TOOLS_ENABLED_CHANNEL) === true
) {
  contextBridge.executeInMainWorld({
    func: installLensSiteTools,
    args: [{
      bridge: LENS_SITE_TOOLS_BRIDGE,
      timeoutMs: LENS_SITE_TOOL_TIMEOUT_MS,
      maxJsonBytes: LENS_SITE_TOOL_MAX_JSON_BYTES,
      maxSchemaBytes: LENS_SITE_TOOL_MAX_SCHEMA_BYTES,
      maxCount: LENS_SITE_TOOL_MAX_COUNT,
      maxName: LENS_SITE_TOOL_MAX_NAME,
      maxDescription: LENS_SITE_TOOL_MAX_DESCRIPTION,
    }],
  });
}
