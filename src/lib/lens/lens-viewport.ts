import { z } from "zod";

export const LENS_VIEWPORT_MIN = 240;
export const LENS_VIEWPORT_MAX = 2560;
export const LensViewportDimensionSchema = z.number().int().min(LENS_VIEWPORT_MIN).max(LENS_VIEWPORT_MAX);
export type LensViewportSize = "fit" | { width: number; height?: number };

export const LensViewportArgsSchema = z.object({
  workspaceId: z.string().min(1).max(200),
  lensSessionId: z.string().min(1).max(200).optional(),
  width: z.union([z.literal("fit"), LensViewportDimensionSchema]).describe("Width in CSS pixels, or fit to follow the pane."),
  height: LensViewportDimensionSchema.optional().describe("Height in CSS pixels. Omit to follow the pane height. Only valid with a numeric width."),
}).strict().refine(({ width, height }) => width !== "fit" || height === undefined, {
  // i18n-ignore: MCP schema validation diagnostic
  message: "Height requires a numeric width.",
  path: ["height"],
});
export type LensViewportArgs = z.infer<typeof LensViewportArgsSchema>;

export function lensViewportSizeFromArgs({ width, height }: LensViewportArgs): LensViewportSize {
  return width === "fit" ? "fit" : { width, height };
}

export type LensViewport = {
  innerWidth: number;
  innerHeight: number;
};

export type LensGuestViewportRequest = {
  requestId?: string;
  measureOnly?: true;
  workspaceId: string;
  lensSessionId: string;
  webContentsId: number;
  size: LensViewportSize;
};

export const LensGuestViewportResultSchema = z.object({
  requestId: z.string(),
  viewport: z.object({
    innerWidth: z.number().int().positive(),
    innerHeight: z.number().int().positive(),
  }).strict().nullable(),
}).strict();

export type LensGuestViewportResult = z.infer<typeof LensGuestViewportResultSchema>;
