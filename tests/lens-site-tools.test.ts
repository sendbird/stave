import { describe, expect, test } from "bun:test";
import {
  bindLensAutomation,
  forgetLensAutomation,
  noteLensDirectInput,
  runLensAutomation,
} from "../electron/main/browser/browser-automation-control";
import {
  assertLensSiteToolOrigin,
  callLensSiteTool,
  readLensSiteToolResult,
  validateLensSiteToolInput,
} from "../electron/main/browser/browser-site-tools";
import { getLensSecurityConfig, setLensSecurityConfig } from "../electron/main/browser/browser-security";
import { installLensSiteTools, LENS_SITE_TOOL_MAX_JSON_BYTES } from "../src/lib/lens/lens-site-tools";

const schema = JSON.stringify({
  type: "object",
  properties: {
    rows: {
      type: "array",
      items: { type: "integer", minimum: 1 },
      minItems: 1,
    },
  },
  required: ["rows"],
  additionalProperties: false,
});

describe("Lens site tool input", () => {
  test("accepts valid nested input without coercion", () => {
    expect(validateLensSiteToolInput(schema, { rows: [1, 2] })).toBe('{"rows":[1,2]}');
  });

  test("rejects missing, extra and incorrectly typed fields", () => {
    for (const input of [{}, { rows: [1], extra: true }, { rows: ["1"] }, { rows: [0] }]) {
      expect(() => validateLensSiteToolInput(schema, input)).toThrow("does not match");
    }
  });

  test("rejects unsupported schema features and oversized input", () => {
    const unsupportedSchema = '{"type":"object","properties":{"x":{"type":"string","pattern":"x+"}}}';
    expect(() => validateLensSiteToolInput(unsupportedSchema, {})).toThrow("Unsupported");
    expect(() => validateLensSiteToolInput('{"type":"object","required":["toString"]}', {})).toThrow("Unsupported");
    expect(() => validateLensSiteToolInput(schema, { x: "x".repeat(LENS_SITE_TOOL_MAX_JSON_BYTES) })).toThrow("64 KiB");
  });
});

describe("Lens site tool origin and result", () => {
  test("binds to scheme, host and port across route changes", () => {
    const origin = "https://example.test:444";
    expect(assertLensSiteToolOrigin(`${origin}/new-route`, origin)).toBe(origin);
    for (const url of ["http://example.test:444/", "https://example.test/", "https://other.test:444/"]) {
      expect(() => assertLensSiteToolOrigin(url, origin)).toThrow("origin changed");
    }
  });

  test("applies the current Lens allow and deny lists", () => {
    const previous = getLensSecurityConfig();
    try {
      setLensSecurityConfig({
        ...previous,
        allowedHosts: ["example.test"],
        blockedHosts: ["blocked.example.test"],
      });
      expect(assertLensSiteToolOrigin("https://allowed.example.test/")).toBe("https://allowed.example.test");
      expect(() => assertLensSiteToolOrigin("https://blocked.example.test/")).toThrow("blocked");
      expect(() => assertLensSiteToolOrigin("https://other.test/")).toThrow("limited");
    } finally {
      setLensSecurityConfig(previous);
    }
  });

  test("counts UTF-8 bytes, preserves JSON at the limit and rejects oversized or invalid JSON", () => {
    const value = "é".repeat(LENS_SITE_TOOL_MAX_JSON_BYTES / 2 - 1);
    expect(readLensSiteToolResult(JSON.stringify(value))).toBe(value);
    expect(() => readLensSiteToolResult(JSON.stringify(value + "é"))).toThrow("64 KiB");
    expect(readLensSiteToolResult("null")).toBeNull();
    expect(() => readLensSiteToolResult("{")).toThrow("invalid JSON");
  });
});

describe("Lens site tool takeover", () => {
  test("a takeover during a call aborts the page callback and fails the call", async () => {
    const previous = getLensSecurityConfig();
    setLensSecurityConfig({ ...previous, siteToolsEnabled: true });
    const session = { workspaceId: crypto.randomUUID(), lensSessionId: "site-tools" };
    const registrationId = crypto.randomUUID();
    const scripts: string[] = [];
    let finishCall!: (value: unknown) => void;
    const wc = {
      getURL: () => "https://example.test/app",
      mainFrame: {
        executeJavaScript: (script: string) => {
          scripts.push(script);
          if (script.includes(".list()")) {
            return Promise.resolve([{
              registrationId, name: "save", description: "Save the form",
              schemaJson: JSON.stringify({ type: "object" }),
            }]);
          }
          if (script.includes(".abort(")) {
            finishCall({ status: "aborted" });
            return Promise.resolve(undefined);
          }
          return new Promise((resolve) => { finishCall = resolve; });
        },
      },
    } as unknown as Electron.WebContents;
    try {
      const call = runLensAutomation("stave_lens_call_site_tool", async () => {
        bindLensAutomation(session);
        return callLensSiteTool(wc, { origin: "https://example.test", name: "save", registrationId }, {}, () => {});
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(noteLensDirectInput(session)).toBe(true);
      // The abort goes out with the takeover itself, not at a later check, so
      // a callback that would finish in between still sees its signal fire.
      expect(scripts.some((script) => script.includes(`.abort("https://example.test", "save", "${registrationId}")`))).toBe(true);
      await expect(call).rejects.toThrow("took over");
    } finally {
      forgetLensAutomation(session);
      setLensSecurityConfig(previous);
    }
  });
});

describe("Lens site tool page bridge", () => {
  test("abort fires the running callback's signal and reports the call as aborted", async () => {
    const saved = Object.fromEntries(["window", "document", "location", "isSecureContext"].map((key) => [key, Reflect.get(globalThis, key)]));
    const page = globalThis as unknown as Record<string, unknown>;
    page.window = globalThis;
    page.document = {};
    page.location = { protocol: "https:", origin: "https://example.test" };
    page.isSecureContext = true;
    const pageNavigator = { } as Record<string, unknown>;
    const navigatorDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
    Object.defineProperty(globalThis, "navigator", { value: pageNavigator, configurable: true });
    const bridge = `__staveLensSiteToolsTest${crypto.randomUUID().replaceAll("-", "")}`;
    try {
      installLensSiteTools({
        bridge, timeoutMs: 5_000, maxJsonBytes: 1024, maxSchemaBytes: 1024, maxCount: 4, maxName: 64, maxDescription: 128,
      });
      const modelContext = (page.document as { modelContext: { registerTool: (tool: unknown) => Promise<void> } }).modelContext;
      let sawAbort = false;
      await modelContext.registerTool({
        name: "save",
        description: "Save the form",
        execute: (_input: object, { signal }: { signal: AbortSignal }) => new Promise((resolve) => {
          signal.addEventListener("abort", () => { sawAbort = true; resolve("late"); });
        }),
      });
      const api = page[bridge] as {
        list: () => Array<{ registrationId: string }>;
        call: (origin: string, name: string, id: string, input: string) => Promise<{ status: string }>;
        abort: (origin: string, name: string, id: string) => void;
      };
      const [{ registrationId }] = api.list();
      const call = api.call("https://example.test", "save", registrationId, "{}");
      await Promise.resolve();
      api.abort("https://other.test", "save", registrationId);
      expect(sawAbort).toBe(false);
      api.abort("https://example.test", "save", registrationId);
      expect(await call).toEqual({ status: "aborted" });
      expect(sawAbort).toBe(true);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) Reflect.deleteProperty(globalThis, key);
        else Reflect.set(globalThis, key, value);
      }
      if (navigatorDescriptor) Object.defineProperty(globalThis, "navigator", navigatorDescriptor);
    }
  });
});
