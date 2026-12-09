import { expect, mock, test } from "bun:test";
import type { WebContents } from "electron";

const { captureRedactedLensSurface, paintLensRedactions } = await import(
  "../electron/main/browser/browser-screenshot-redaction"
);

const viewport = { width: 10, height: 8, offsetX: 0, offsetY: 0, scale: 1 };
const opaqueBlack = [0, 0, 0, 255];
const unredacted = [255, 255, 255, 255];

function paint(
  rect: { x: number; y: number; width: number; height: number },
  outputArea?: { x: number; y: number; width: number; height: number },
) {
  const image = { width: 20, height: 16 };
  const bitmap = Buffer.alloc(image.width * image.height * 4, 255);
  const redactions = paintLensRedactions(bitmap, image, { viewport, rects: [rect] }, outputArea);
  return {
    redactions,
    pixelAt(x: number, y: number) {
      const start = (y * image.width + x) * 4;
      return [...bitmap.subarray(start, start + 4)];
    },
  };
}

test("covers fractional CSS bounds with opaque pixels at DPR 2", () => {
  const { pixelAt, redactions } = paint({ x: 2.25, y: 2.75, width: 3.1, height: 2 });
  expect(redactions).toBe(1);
  expect(pixelAt(4, 5)).toEqual(opaqueBlack);
  expect(pixelAt(10, 9)).toEqual(opaqueBlack);
  expect(pixelAt(3, 5)).toEqual(unredacted);
  expect(pixelAt(11, 9)).toEqual(unredacted);
});

test("paints before stitching the bottom of a full-page tile", () => {
  // Document y=103, actual scroll y=100, tile starts at document y=102.
  const { pixelAt, redactions } = paint(
    { x: 1, y: 3, width: 2, height: 1 },
    { x: 0, y: 4, width: 20, height: 12 },
  );
  expect(redactions).toBe(1);
  // The tile copies from bitmap row 4. The region lands two pixels below it.
  expect(pixelAt(2, 6)).toEqual(opaqueBlack);
  expect(pixelAt(2, 5)).toEqual(unredacted);
});

test("paints a selector clip's intersection and counts only regions it contains", () => {
  const sensitive = { x: 2, y: 3, width: 3, height: 2 };
  const clip = { x: 6, y: 8, width: 10, height: 8 };
  const { pixelAt, redactions } = paint(sensitive, clip);
  expect(redactions).toBe(1);
  // The first cropped pixel is at (6, 8) in the source bitmap.
  expect(pixelAt(clip.x, clip.y)).toEqual(opaqueBlack);
  expect(pixelAt(clip.x + 4, clip.y)).toEqual(unredacted);
  expect(paint(sensitive, { ...clip, x: 10 }).redactions).toBe(0);
});

test("rejects before copying any image when isolated geometry cannot be measured", async () => {
  const capturePage = mock();
  const guest = {
    executeJavaScriptInIsolatedWorld: async () => { throw new Error("detached context"); },
    capturePage,
  } as unknown as WebContents;
  await expect(captureRedactedLensSurface(guest, () => {})).rejects.toThrow("could not measure sensitive regions");
  expect(capturePage).not.toHaveBeenCalled();
});
