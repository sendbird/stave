import { describe, expect, test } from "bun:test";
import {
  buildProviderBrowserFallbackPrompt,
  isClaudeChromeToolName,
  isPlainWebFetchToolName,
  isProviderBrowserAuthWallOutput,
  parseProviderBrowserDomains,
  promptRequestsProviderBrowser,
  promptTargetsProviderBrowserDomain,
  providerBrowserModeSettingsPatch,
  resolveProviderBrowserMode,
  resolveWebFetchToolUrl,
  shouldActivateProviderBrowser,
} from "@/lib/provider-browser";

describe("provider browser activation", () => {
  test("matches only a standalone @web reference", () => {
    expect(promptRequestsProviderBrowser("Inspect @web")).toBe(true);
    expect(promptRequestsProviderBrowser("Inspect (@WEB), please")).toBe(true);
    expect(promptRequestsProviderBrowser("Inspect @website")).toBe(false);
    expect(promptRequestsProviderBrowser("mail@web.example")).toBe(false);
  });

  test("activates only for interactive primary turns", () => {
    expect(
      shouldActivateProviderBrowser({
        prompt: "Inspect @web",
        secondaryReadOnly: false,
        unattendedAutomation: false,
      }),
    ).toBe(true);
    for (const blocked of [
      { secondaryReadOnly: true, unattendedAutomation: false },
      { secondaryReadOnly: false, unattendedAutomation: true },
    ]) {
      expect(
        shouldActivateProviderBrowser({ prompt: "Inspect @web", ...blocked }),
      ).toBe(false);
    }
  });

  test("recognizes only Claude's native Chrome MCP namespace", () => {
    expect(isClaudeChromeToolName("mcp__claude-in-chrome__read_page")).toBe(
      true,
    );
    expect(
      isClaudeChromeToolName("mcp__stave-local-mcp__stave_lens_snapshot"),
    ).toBe(false);
  });
});

describe("provider browser automatic fallback", () => {
  test("tries Lens first even for known hosts unless early connection is opted in", () => {
    const base = {
      prompt: "Inspect https://claude.ai/code/artifact/example and https://wiki.corp.example/private",
      secondaryReadOnly: false,
      unattendedAutomation: false,
      autoFallbackEnabled: true,
      autoFallbackDomains: ["corp.example"],
    };
    expect(shouldActivateProviderBrowser(base)).toBe(false);
    expect(shouldActivateProviderBrowser({ ...base, autoArmEnabled: false })).toBe(false);
    expect(shouldActivateProviderBrowser({ ...base, autoArmEnabled: true })).toBe(true);
    expect(shouldActivateProviderBrowser({ ...base, autoArmEnabled: true, autoFallbackEnabled: false })).toBe(false);
    expect(shouldActivateProviderBrowser({ ...base, prompt: "@web inspect the page" })).toBe(true);
  });
  test("normalizes the shapes people paste into the auto-arm host list", () => {
    expect(
      parseProviderBrowserDomains(
        "https://wiki.corp.example/space/x, *.docs.corp.example\nBUILD.corp.example:8443 dup.example, dup.example",
      ),
    ).toEqual([
      "wiki.corp.example",
      "docs.corp.example",
      "build.corp.example",
      "dup.example",
    ]);
    expect(parseProviderBrowserDomains("")).toEqual([]);
    expect(parseProviderBrowserDomains(undefined)).toEqual([]);
  });

  test("drops wildcard entries that would arm every host", () => {
    expect(parseProviderBrowserDomains("*, *.*, a*.example")).toEqual([]);
  });

  test("matches a prompt URL against a host and its subdomains only", () => {
    const domains = ["corp.example"];
    expect(
      promptTargetsProviderBrowserDomain({
        prompt: "Read https://wiki.corp.example/page/12 for me.",
        domains,
      }),
    ).toBe(true);
    expect(
      promptTargetsProviderBrowserDomain({ prompt: "corp.example", domains }),
    ).toBe(false);
    // Suffix matching must be label-aware in both directions.
    expect(
      promptTargetsProviderBrowserDomain({
        prompt: "Read https://notcorp.example/page",
        domains,
      }),
    ).toBe(false);
    expect(
      promptTargetsProviderBrowserDomain({
        prompt: "Read https://corp.example.attacker.test/page",
        domains,
      }),
    ).toBe(false);
  });

  test("ignores trailing sentence punctuation when reading the host", () => {
    expect(
      promptTargetsProviderBrowserDomain({
        prompt: "Check https://wiki.corp.example/a.",
        domains: ["corp.example"],
      }),
    ).toBe(true);
  });

  test("arms a known auth-walled host only when the setting is on", () => {
    const prompt =
      "Summarize https://claude.ai/code/artifact/8b90a8cf-eb29-463d-8a7b-a426cc840941";
    const base = {
      prompt,
      secondaryReadOnly: false,
      unattendedAutomation: false,
    };
    expect(shouldActivateProviderBrowser(base)).toBe(false);
    expect(
      shouldActivateProviderBrowser({ ...base, autoFallbackEnabled: true, autoArmEnabled: true }),
    ).toBe(true);
  });

  test("keeps the two hard blocks above the auto-arm setting", () => {
    const base = {
      prompt: "Summarize https://claude.ai/code/artifact/abc",
      secondaryReadOnly: false,
      unattendedAutomation: false,
      autoFallbackEnabled: true, autoArmEnabled: true,
      autoFallbackDomains: ["corp.example"],
    };
    for (const blocked of [
      { secondaryReadOnly: true },
      { unattendedAutomation: true },
    ]) {
      expect(shouldActivateProviderBrowser({ ...base, ...blocked })).toBe(
        false,
      );
    }
  });

  test("arms user-listed hosts alongside the built-in ones", () => {
    expect(
      shouldActivateProviderBrowser({
        prompt: "Read https://wiki.corp.example/x",
        secondaryReadOnly: false,
        unattendedAutomation: false,
        autoFallbackEnabled: true, autoArmEnabled: true,
        autoFallbackDomains: ["corp.example"],
      }),
    ).toBe(true);
    expect(
      shouldActivateProviderBrowser({
        prompt: "Read https://unrelated.example/x",
        secondaryReadOnly: false,
        unattendedAutomation: false,
        autoFallbackEnabled: true, autoArmEnabled: true,
        autoFallbackDomains: ["corp.example"],
      }),
    ).toBe(false);
  });

  test("Always mode attaches the browser to any interactive prompt", () => {
    const base = {
      prompt: "Check the deploy dashboard and tell me what failed",
      secondaryReadOnly: false,
      unattendedAutomation: false,
    };
    expect(shouldActivateProviderBrowser(base)).toBe(false);
    expect(
      shouldActivateProviderBrowser({ ...base, autoFallbackEnabled: true, autoArmEnabled: true }),
    ).toBe(false);
    expect(shouldActivateProviderBrowser({ ...base, alwaysEnabled: true })).toBe(
      true,
    );
    // The hard blocks stay above Always mode too.
    for (const blocked of [
      { secondaryReadOnly: true },
      { unattendedAutomation: true },
    ]) {
      expect(
        shouldActivateProviderBrowser({
          ...base,
          alwaysEnabled: true,
          ...blocked,
        }),
      ).toBe(false);
    }
  });

  test("maps the browser mode to and from the two stored booleans", () => {
    for (const mode of ["explicit", "auto", "always"] as const) {
      const patch = providerBrowserModeSettingsPatch(mode);
      expect(
        resolveProviderBrowserMode({
          autoFallback: patch.providerBrowserAutoFallback,
          alwaysOn: patch.providerBrowserAlwaysOn,
        }),
      ).toBe(mode);
    }
    // A saved fallback opt-out from before Always mode existed reads as explicit.
    expect(
      resolveProviderBrowserMode({ autoFallback: false, alwaysOn: undefined }),
    ).toBe("explicit");
    expect(providerBrowserModeSettingsPatch("always")).toEqual({
      providerBrowserAutoFallback: true,
      providerBrowserAlwaysOn: true,
    });
  });

  test("recognizes the plain fetch tools and nothing else", () => {
    expect(isPlainWebFetchToolName("WebFetch")).toBe(true);
    expect(isPlainWebFetchToolName("web_fetch")).toBe(true);
    expect(isPlainWebFetchToolName("WebSearch")).toBe(false);
    expect(isPlainWebFetchToolName("mcp__claude-in-chrome__navigate")).toBe(
      false,
    );
  });

  test("detects auth walls without firing on ordinary failures", () => {
    for (const blocked of [
      "Request failed with status code 403",
      "HTTP 401 Unauthorized",
      "<title>Just a moment...</title><script>Enable JavaScript and cookies to continue",
      "Attention Required! | Cloudflare",
      "Please sign in to continue reading",
      "Authentication required",
    ]) {
      expect(isProviderBrowserAuthWallOutput(blocked)).toBe(true);
    }
    for (const allowed of [
      "",
      "   ",
      "404 Not Found",
      "The page explains how to sign in to the dashboard from the settings menu.",
      // Long prose about authentication is documentation, not a wall.
      `Chapter 3. Authentication is required for every endpoint. ${"x".repeat(2100)}`,
      "Timed out after 30000ms",
    ]) {
      expect(isProviderBrowserAuthWallOutput(allowed)).toBe(false);
    }
  });

  test("reads the fetched URL from either input shape", () => {
    expect(
      resolveWebFetchToolUrl('{"url":"https://claude.ai/x","prompt":"read"}'),
    ).toBe("https://claude.ai/x");
    expect(resolveWebFetchToolUrl("fetch https://claude.ai/y now")).toBe(
      "https://claude.ai/y",
    );
    expect(resolveWebFetchToolUrl("   ")).toBe(null);
    expect(resolveWebFetchToolUrl('{"prompt":"read"}')).toBe(null);
  });

  test("builds a retry prompt that re-arms the browser and cannot loop", () => {
    const prompt = buildProviderBrowserFallbackPrompt({
      urls: ["https://claude.ai/x", "https://claude.ai/x", " "],
    });
    // The @web token is both the activation trigger and the loop breaker.
    expect(promptRequestsProviderBrowser(prompt)).toBe(true);
    expect(prompt).toContain("- https://claude.ai/x");
    expect(prompt.match(/https:\/\/claude\.ai\/x/g)).toHaveLength(1);
    expect(
      promptRequestsProviderBrowser(
        buildProviderBrowserFallbackPrompt({ urls: [] }),
      ),
    ).toBe(true);
  });
});

test("browse never inherits native Chrome automatic approval", async () => {
  const { isBrowseMcpToolName, resolveProviderBrowserBackend, buildBrowseBrowserInstructions } = await import("../src/lib/provider-browser");
  expect(resolveProviderBrowserBackend(undefined)).toBe("native");
  expect(resolveProviderBrowserBackend("browse")).toBe("browse");
  expect(isBrowseMcpToolName("mcp__browse__execute")).toBe(true);
  expect(isClaudeChromeToolName("mcp__browse__execute")).toBe(false);
  for (const provider of ["claude-code", "codex"] as const) {
    const instructions = buildBrowseBrowserInstructions(provider);
    for (const rule of ["status", "session_new", "sharedSession", "session_adopt", "handoff()", "Continue", "Settings > Browser", "Do not substitute Lens"]) expect(instructions).toContain(rule);
  }
});

test("the native connection keeps the provider Chrome instructions unchanged", async () => {
  const { CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS } = await import("../electron/providers/claude-browser-instructions");
  const { buildClaudeSystemPrompt } = await import("../electron/providers/claude-system-prompt");
  const { CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS, buildCodexDeveloperInstructions } = await import("../electron/providers/codex-runtime-config");
  const claude = (backend?: "native" | "browse") => buildClaudeSystemPrompt({ cwd: "/tmp/workspace", providerBrowserBackend: backend });
  expect(claude("native")).toEqual(claude());
  expect(JSON.stringify(claude())).toContain(JSON.stringify(CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS).slice(1, -1));
  expect(JSON.stringify(claude("browse"))).not.toContain(JSON.stringify(CLAUDE_STAVE_NATIVE_BROWSER_INSTRUCTIONS).slice(1, -1));
  const codex = (backend?: "native" | "browse") => buildCodexDeveloperInstructions({ runtimeOptions: backend ? { providerBrowserBackend: backend } : undefined });
  expect(codex("native")).toBe(codex());
  expect(codex()).toContain(CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS);
  expect(codex("browse")).not.toContain(CODEX_STAVE_NATIVE_BROWSER_INSTRUCTIONS);
});
