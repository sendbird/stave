import { describe, expect, test } from "bun:test";
import {
  assertLensSiteToolOrigin,
  readLensSiteToolResult,
  validateLensSiteToolInput,
} from "../electron/main/browser/browser-site-tools";
import { getLensSecurityConfig, setLensSecurityConfig } from "../electron/main/browser/browser-security";
import { LENS_SITE_TOOL_MAX_JSON_BYTES } from "../src/lib/lens/lens-site-tools";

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
