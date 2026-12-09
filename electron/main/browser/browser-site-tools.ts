import { Buffer } from "node:buffer";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/sdk/validation/ajv";
import { z } from "zod";
import {
  LENS_SITE_TOOLS_BRIDGE,
  LENS_SITE_TOOL_MAX_COUNT,
  LENS_SITE_TOOL_MAX_DESCRIPTION,
  LENS_SITE_TOOL_MAX_JSON_BYTES,
  LENS_SITE_TOOL_MAX_NAME,
  LENS_SITE_TOOL_MAX_SCHEMA_BYTES,
  LENS_SITE_TOOL_TIMEOUT_MS,
} from "../../../src/lib/lens/lens-site-tools";
import { assertLensAutomationAllowed } from "./browser-automation-control";
import { assertNavigationAllowed, getLensSecurityConfig } from "./browser-security";

const descriptorSchema = z.object({
  registrationId: z.uuid(),
  name: z.string().min(1).max(LENS_SITE_TOOL_MAX_NAME),
  description: z.string().trim().min(1).max(LENS_SITE_TOOL_MAX_DESCRIPTION),
  schemaJson: z.string().max(LENS_SITE_TOOL_MAX_SCHEMA_BYTES),
});

// Limit work done on page-supplied schemas in the main process. In particular,
// exclude regex, references, schema IDs and combinators before compiling.
const schemaProperty = z.string().refine((name) => !(name in Object.prototype));
const schemaNode: z.ZodType<Record<string, unknown>> = z.strictObject({
  type: z.enum(["object", "array", "string", "number", "integer", "boolean", "null"]).optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  properties: z.record(schemaProperty, z.lazy(() => schemaNode)).optional(),
  required: z.array(schemaProperty).optional(),
  additionalProperties: z.union([z.boolean(), z.lazy(() => schemaNode)]).optional(),
  items: z.lazy(() => schemaNode).optional(),
  enum: z.array(z.json()).min(1).optional(),
  const: z.json().optional(),
  default: z.json().optional(),
  minLength: z.int().nonnegative().optional(),
  maxLength: z.int().nonnegative().optional(),
  minItems: z.int().nonnegative().optional(),
  maxItems: z.int().nonnegative().optional(),
  minimum: z.number().optional(),
  maximum: z.number().optional(),
  exclusiveMinimum: z.number().optional(),
  exclusiveMaximum: z.number().optional(),
});

function withinSchemaDepth(value: unknown, depth = 0): boolean {
  if (typeof value !== "object" || value === null) return true;
  return depth < 12 && Object.values(value).every((child) => withinSchemaDepth(child, depth + 1));
}

function parseSiteToolSchema(schemaJson: string): Record<string, unknown> {
  try {
    if (Buffer.byteLength(schemaJson) <= LENS_SITE_TOOL_MAX_SCHEMA_BYTES) {
      const raw: unknown = JSON.parse(schemaJson);
      if (withinSchemaDepth(raw)) {
        const schema = schemaNode.parse(raw);
        if (schema.type === "object") return schema;
      }
    }
  } catch {
    // Never return page-authored schema or parser errors as operational advice.
  }
  throw new Error("Unsupported Lens site tool input schema.");
}

export function validateLensSiteToolInput(schemaJson: string, input: Record<string, unknown>): string {
  const schema = parseSiteToolSchema(schemaJson);
  const inputJson = JSON.stringify(input);
  if (Buffer.byteLength(inputJson) > LENS_SITE_TOOL_MAX_JSON_BYTES) {
    throw new Error("Lens site tool input exceeds 64 KiB.");
  }
  let valid = false;
  try {
    valid = new AjvJsonSchemaValidator().getValidator(schema)(JSON.parse(inputJson)).valid;
  } catch {
    throw new Error("Unsupported Lens site tool input schema.");
  }
  if (!valid) throw new Error("Lens site tool input does not match its JSON schema.");
  return inputJson;
}

export function assertLensSiteToolOrigin(url: string, expectedOrigin?: string): string {
  assertNavigationAllowed(url);
  const origin = new URL(url).origin;
  if (expectedOrigin !== undefined && expectedOrigin !== origin) {
    throw new Error("Lens site tool origin changed. List tools on the current page.");
  }
  return origin;
}

export function readLensSiteToolResult(json: string): unknown {
  if (Buffer.byteLength(json) > LENS_SITE_TOOL_MAX_JSON_BYTES) {
    throw new Error("Lens site tool result exceeds 64 KiB.");
  }
  try {
    return JSON.parse(json);
  } catch {
    throw new Error("Lens site tool returned invalid JSON.");
  }
}

export function lensSiteToolsEnabled(): boolean {
  return getLensSecurityConfig().siteToolsEnabled === true;
}

/** How often a running site tool call checks for a takeover or pause. */
const LENS_SITE_TOOL_PAUSE_POLL_MS = 100;

type SiteToolTarget = { origin: string; name: string; registrationId: string };

async function evaluateSiteTool(wc: Electron.WebContents, origin: string, operation: string): Promise<unknown> {
  assertLensAutomationAllowed();
  if (!lensSiteToolsEnabled()) throw new Error("Lens site tools are disabled.");
  assertLensSiteToolOrigin(wc.getURL(), origin);
  const frame = wc.mainFrame;
  const deadline = Date.now() + LENS_SITE_TOOL_TIMEOUT_MS;
  const script = `location.origin === ${JSON.stringify(origin)} && Date.now() < ${deadline}
    ? window[${JSON.stringify(LENS_SITE_TOOLS_BRIDGE)}]?.${operation}
    : undefined`;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result: unknown = await Promise.race([
      frame.executeJavaScript(script),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () => reject(new Error("Lens site tool page did not respond before the timeout.")),
          LENS_SITE_TOOL_TIMEOUT_MS + 1_000,
        );
      }),
    ]);
    assertLensAutomationAllowed();
    if (!lensSiteToolsEnabled()) throw new Error("Lens site tools are disabled.");
    assertLensSiteToolOrigin(wc.getURL(), origin);
    return result;
  } finally {
    clearTimeout(timeout);
  }
}

async function readDescriptorList(wc: Electron.WebContents, origin: string) {
  const value = await evaluateSiteTool(wc, origin, "list()");
  const descriptors = z.array(descriptorSchema).max(LENS_SITE_TOOL_MAX_COUNT).safeParse(value ?? []);
  return descriptors.success ? descriptors.data : [];
}

export async function listLensSiteTools(wc: Electron.WebContents) {
  const url = wc.getURL();
  if (!lensSiteToolsEnabled() || !/^https?:/.test(url)) return [];
  const origin = assertLensSiteToolOrigin(url);
  const descriptors = await readDescriptorList(wc, origin);
  return descriptors.flatMap(({ registrationId, name, description, schemaJson }) => {
    try {
      return [{ registrationId, name, description, origin, inputSchema: parseSiteToolSchema(schemaJson) }];
    } catch {
      return [];
    }
  });
}

export async function callLensSiteTool(
  wc: Electron.WebContents,
  { origin, name, registrationId }: SiteToolTarget,
  input: Record<string, unknown>,
  onAction: () => void,
): Promise<unknown> {
  const descriptors = await readDescriptorList(wc, origin);
  const tool = descriptors.find((item) => item.name === name && item.registrationId === registrationId);
  if (!tool) throw new Error("Lens site tool registration expired. List tools on the current page.");
  const inputJson = validateLensSiteToolInput(tool.schemaJson, input);
  onAction();
  const args = [origin, name, registrationId, inputJson].map((value) => JSON.stringify(value)).join(", ");
  // A takeover or pause during the callback aborts it in the page, so the
  // callback's signal fires and no further result is used.
  let stopped: unknown;
  const watch = setInterval(() => {
    if (stopped !== undefined) return;
    try {
      assertLensAutomationAllowed();
    } catch (error) {
      stopped = error;
      const abortArgs = [origin, name, registrationId].map((item) => JSON.stringify(item)).join(", ");
      void wc.mainFrame
        .executeJavaScript(`window[${JSON.stringify(LENS_SITE_TOOLS_BRIDGE)}]?.abort(${abortArgs})`)
        .catch(() => undefined);
    }
  }, LENS_SITE_TOOL_PAUSE_POLL_MS);
  let value: unknown;
  try {
    value = await evaluateSiteTool(wc, origin, `call(${args})`);
  } finally {
    clearInterval(watch);
  }
  if (stopped !== undefined) throw stopped;
  const result = z.object({ status: z.string(), json: z.string().optional() }).safeParse(value);
  if (result.data?.status === "ok" && result.data.json !== undefined) {
    return readLensSiteToolResult(result.data.json);
  }
  if (result.data?.status === "busy") throw new Error("Lens site tool is already running.");
  if (result.data?.status === "oversized-result") throw new Error("Lens site tool result exceeds 64 KiB.");
  if (result.data?.status === "invalid-result") throw new Error("Lens site tool returned invalid JSON.");
  if (result.data?.status === "aborted") throw new Error("Lens site tool timed out or was unregistered.");
  if (result.data?.status === "failed") throw new Error("Lens site tool callback failed.");
  throw new Error("Lens site tool registration expired. List tools on the current page.");
}
