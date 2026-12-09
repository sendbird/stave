/** Shared by the sandboxed guest preload and the Electron main process. */
export const LENS_SITE_TOOLS_ENABLED_CHANNEL = "lens:site-tools-enabled";
export const LENS_SITE_TOOLS_BRIDGE = "__staveLensSiteTools";
export const LENS_SITE_TOOL_TIMEOUT_MS = 5_000;
export const LENS_SITE_TOOL_MAX_JSON_BYTES = 64 * 1024;
export const LENS_SITE_TOOL_MAX_SCHEMA_BYTES = 8 * 1024;
export const LENS_SITE_TOOL_MAX_COUNT = 24;
export const LENS_SITE_TOOL_MAX_NAME = 128;
export const LENS_SITE_TOOL_MAX_DESCRIPTION = 512;

export function installLensSiteTools(options: {
  bridge: string;
  timeoutMs: number;
  maxJsonBytes: number;
  maxSchemaBytes: number;
  maxCount: number;
  maxName: number;
  maxDescription: number;
}): void {
  // Electron serializes this function into the page's main world. Keep all
  // state here so the callback never crosses the isolated preload boundary.
  const pageDocument = document as Document & { modelContext?: unknown };
  const pageNavigator = navigator as Navigator & { modelContext?: unknown };
  if (
    !window.isSecureContext ||
    !/^https?:$/.test(location.protocol) ||
    pageDocument.modelContext ||
    pageNavigator.modelContext
  ) {
    return;
  }

  type Tool = {
    name: string;
    description: string;
    inputSchema?: object;
    execute: (input: object, options: { signal: AbortSignal }) => unknown;
  };
  const registry = new Map<string, {
    registrationId: string;
    name: string;
    description: string;
    schemaJson: string;
    execute: Tool["execute"];
    controller?: AbortController;
  }>();
  const origin = location.origin;
  const encode = new TextEncoder();
  const stringify = JSON.stringify;
  const parse = JSON.parse;
  const uuid = crypto.randomUUID.bind(crypto);

  const modelContext = Object.freeze({
    async registerTool(tool: Tool, registerOptions?: { signal?: AbortSignal }) {
      const { name, description, inputSchema = { type: "object" }, execute } = tool;
      if (
        typeof name !== "string" || !name.trim() || name.length > options.maxName ||
        typeof description !== "string" || !description.trim() ||
        description.length > options.maxDescription ||
        typeof execute !== "function" || registry.has(name)
      ) {
        throw new TypeError("Invalid or duplicate Lens site tool.");
      }
      if (registerOptions?.signal?.aborted) return;
      if (registry.size >= options.maxCount) throw new Error("Lens site tool limit reached.");
      const schemaJson = stringify(inputSchema);
      if (!schemaJson || encode.encode(schemaJson).byteLength > options.maxSchemaBytes) {
        throw new TypeError("Invalid or oversized Lens site tool input schema.");
      }
      const registration = { registrationId: uuid(), name, description, schemaJson, execute };
      registry.set(name, registration);
      registerOptions?.signal?.addEventListener("abort", () => {
        if (registry.get(name) === registration) modelContext.unregisterTool(name);
      }, { once: true });
    },
    unregisterTool(name: string) {
      registry.get(name)?.controller?.abort();
      registry.delete(name);
    },
    async provideContext({ tools }: { tools: Tool[] }) {
      for (const name of registry.keys()) modelContext.unregisterTool(name);
      for (const tool of tools) await modelContext.registerTool(tool);
    },
    clearContext() {
      for (const name of registry.keys()) modelContext.unregisterTool(name);
    },
  });

  Object.defineProperty(pageDocument, "modelContext", { value: modelContext });
  Object.defineProperty(pageNavigator, "modelContext", { value: modelContext });
  Object.defineProperty(window, options.bridge, {
    value: Object.freeze({
      list() {
        return Array.from(registry.values(), ({ registrationId, name, description, schemaJson }) => ({
          registrationId, name, description, schemaJson,
        }));
      },
      abort(expectedOrigin: string, name: string, registrationId: string) {
        const tool = registry.get(name);
        if (location.origin === expectedOrigin && tool?.registrationId === registrationId) {
          tool.controller?.abort();
        }
      },
      async call(expectedOrigin: string, name: string, registrationId: string, inputJson: string) {
        const tool = registry.get(name);
        if (location.origin !== expectedOrigin || expectedOrigin !== origin ||
            !tool || tool.registrationId !== registrationId) {
          return { status: "stale" };
        }
        if (tool.controller) return { status: "busy" };
        const controller = new AbortController();
        tool.controller = controller;
        let timeout: ReturnType<typeof setTimeout> | undefined;
        try {
          const result = await Promise.race([
            Promise.resolve().then(() => tool.execute(parse(inputJson), { signal: controller.signal })),
            new Promise<never>((_resolve, reject) => {
              timeout = setTimeout(() => {
                reject(new Error("Lens site tool timed out."));
                controller.abort();
              }, options.timeoutMs);
              // Stave aborts a running call when the user takes over the page.
              controller.signal.addEventListener("abort", () => reject(new Error("Lens site tool aborted.")), { once: true });
            }),
          ]);
          if (controller.signal.aborted) return { status: "stale" };
          const json = stringify(result);
          if (json === undefined) return { status: "invalid-result" };
          if (json.length > options.maxJsonBytes || encode.encode(json).byteLength > options.maxJsonBytes) {
            return { status: "oversized-result" };
          }
          return { status: "ok", json };
        } catch {
          return { status: controller.signal.aborted ? "aborted" : "failed" };
        } finally {
          clearTimeout(timeout);
          delete tool.controller;
        }
      },
    }),
  });
}
