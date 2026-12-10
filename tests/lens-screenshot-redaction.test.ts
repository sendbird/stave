import { expect, mock, test } from "bun:test";
import type { WebContents } from "electron";

const {
  captureRedactedLensSurface,
  LENS_REDACTION_MAX_SUBTREE_ELEMENTS,
  lensRedactionMeasurementScript,
  paintLensRedactions,
} = await import("../electron/main/browser/browser-screenshot-redaction");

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

type Box = { left: number; top: number; right: number; bottom: number };

const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

/** The DOM surface the measurement script reads, with fixed layout boxes. */
class FakeElement {
  readonly children: FakeElement[] = [];
  shadowRoot: FakeShadowRoot | null = null;
  readonly contentDocument = null;
  readonly ownerDocument: FakeDocument;
  readonly localName: string;
  readonly type: string;
  readonly pseudoStyles: Record<string, Record<string, string>> = {};
  hostStyle: Record<string, string> = {};
  scrollWidth = 0;
  scrollHeight = 0;

  constructor(
    owner: FakeDocument,
    tag: string,
    private readonly attributes: Record<string, string> = {},
    private readonly boxes: Box[] = [],
    readonly textBoxes: Box[] = [],
  ) {
    this.ownerDocument = owner;
    this.localName = tag;
    this.type = attributes.type ?? "";
  }

  append(...children: FakeElement[]) {
    this.children.push(...children);
    return this;
  }

  attachShadow(...children: FakeElement[]) {
    this.shadowRoot = new FakeShadowRoot(this.ownerDocument, children);
    return this;
  }

  hasAttribute(name: string) { return name in this.attributes; }
  getAttribute(name: string) { return this.attributes[name] ?? null; }
  getClientRects() { return this.boxes; }
  getBoundingClientRect() { return this.boxes[0] ?? box(0, 0, 0, 0); }
  querySelectorAll() { return descendants(this.children); }
}

class FakeShadowRoot {
  constructor(readonly ownerDocument: FakeDocument, readonly children: FakeElement[]) {}
  querySelectorAll() { return descendants(this.children); }
}

class FakeDocument {
  readonly documentElement: FakeElement;
  readonly defaultView = {
    // Chromium's computed defaults for every property the measurement reads.
    getComputedStyle: (node: FakeElement, pseudo?: string) => ({
      content: pseudo === "::marker" ? "normal" : "none", display: "inline", position: "static",
      top: "auto", left: "auto", right: "auto", bottom: "auto",
      transform: "none", translate: "none", rotate: "none", scale: "none", float: "none",
      marginTop: "0px", marginLeft: "0px", letterSpacing: "normal", wordSpacing: "0px",
      direction: "ltr", writingMode: "horizontal-tb", textAlign: "start", textIndent: "0px",
      flexDirection: "row", flexWrap: "nowrap", justifyContent: "normal", alignContent: "normal",
      alignItems: "normal", justifyItems: "normal", alignSelf: "auto", justifySelf: "auto",
      listStylePosition: "outside", listStyleType: "disc",
      ...(pseudo ? node.pseudoStyles[pseudo] : node.hostStyle),
    }),
  };
  constructor() { this.documentElement = new FakeElement(this, "html"); }
  querySelectorAll() { return [this.documentElement, ...this.documentElement.querySelectorAll()]; }
  createRange() {
    let contents: FakeElement[] = [];
    return {
      selectNodeContents(node: FakeElement | FakeShadowRoot) {
        contents = node instanceof FakeElement ? [node] : node.children;
      },
      // Text boxes of the selected light tree, plus contained element boxes.
      getClientRects() {
        return contents.flatMap((root) => [
          ...root.textBoxes,
          ...root.querySelectorAll().flatMap((node) => [...node.getClientRects(), ...node.textBoxes]),
        ]);
      },
    };
  }
}

function descendants(children: FakeElement[]): FakeElement[] {
  return children.flatMap((child) => [child, ...descendants(child.children)]);
}

function measure(document: FakeDocument) {
  const run = new Function(
    "document", "getComputedStyle", "window", "innerWidth", "innerHeight", "scrollX", "scrollY",
    `return ${lensRedactionMeasurementScript}`,
  );
  return run(document, () => ({}), {}, 10, 8, 0, 0) as {
    rects: { x: number; y: number; width: number; height: number }[];
  };
}

test("covers a positioned descendant drawn outside a redacted element's box", () => {
  const document = new FakeDocument();
  const redacted = new FakeElement(document, "div", { "data-stave-redact": "" }, [box(1, 1, 5, 3)]);
  // position:absolute; top:120% places the child below its parent's box.
  redacted.append(new FakeElement(document, "span", {}, [box(1, 5, 4, 7)]));
  document.documentElement.append(redacted, new FakeElement(document, "p", {}, [box(6, 5, 9, 7)]));

  const { rects } = measure(document);
  expect(rects).toEqual([
    { x: 1, y: 1, width: 4, height: 2 },
    { x: 1, y: 5, width: 3, height: 2 },
  ]);
  const image = { width: 20, height: 16 };
  const bitmap = Buffer.alloc(image.width * image.height * 4, 255);
  expect(paintLensRedactions(bitmap, image, { viewport, rects })).toBe(2);
  const pixelAt = (x: number, y: number) => [...bitmap.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
  // CSS (2, 6) inside the escaped child is device pixel (4, 12) at DPR 2.
  expect(pixelAt(4, 12)).toEqual(opaqueBlack);
  // The non-sensitive sibling stays visible.
  expect(pixelAt(14, 12)).toEqual(unredacted);
});

test("covers overflowing text and open shadow descendants of a sensitive element", () => {
  const document = new FakeDocument();
  const host = new FakeElement(document, "div", { autocomplete: "one-time-code" }, [box(0, 0, 4, 2)], [box(0, 2, 8, 3)]);
  host.attachShadow(new FakeElement(document, "div", {}, [box(5, 5, 7, 6)]));
  document.documentElement.append(host);

  expect(measure(document).rects).toEqual([
    { x: 0, y: 0, width: 4, height: 2 },
    { x: 5, y: 5, width: 2, height: 1 },
    { x: 0, y: 2, width: 8, height: 1 },
  ]);
});

test("covers in-flow ::before/::after content, including what overflows the element", () => {
  const document = new FakeDocument();
  const redacted = new FakeElement(document, "span", { "data-stave-redact": "" }, [box(1, 1, 4, 2)]);
  // `content: attr(data-code)` with `white-space: nowrap` runs past the box.
  redacted.pseudoStyles["::after"] = { content: "attr(data-code)" };
  redacted.scrollWidth = 8;
  redacted.scrollHeight = 1;
  document.documentElement.append(redacted);

  expect(measure(document).rects).toEqual([
    { x: 1, y: 1, width: 3, height: 1 },
    { x: 1, y: 1, width: 8, height: 1 },
  ]);
});

test("fails closed when sensitive generated content is out of flow or transformed", () => {
  for (const style of [{ position: "absolute" }, { position: "fixed" }, { transform: "matrix(1, 0, 0, 1, 0, 40)" }, { float: "left" }]) {
    const document = new FakeDocument();
    const child = new FakeElement(document, "i", {}, [box(1, 1, 2, 2)]);
    child.pseudoStyles["::before"] = { content: "\"1234\"", ...style };
    document.documentElement.append(
      new FakeElement(document, "div", { "data-stave-redact": "" }, [box(0, 0, 4, 4)]).append(child),
    );
    expect(() => measure(document)).toThrow("Sensitive generated content cannot be measured");
  }
});

test("fails closed when sensitive generated content can be drawn left of or above its element", () => {
  const pseudoStyles: Record<string, string>[] = [
    { position: "relative", left: "-40px" },
    { position: "relative", top: "-40px" },
    { position: "relative", right: "40px" },
    { position: "relative", bottom: "40px" },
    { display: "block", marginTop: "-40px" },
    { marginLeft: "-40px" },
    { letterSpacing: "-20px" },
    { display: "block", textIndent: "-40px" },
    { display: "block", direction: "rtl" },
    { display: "block", textAlign: "right" },
    { rotate: "180deg" },
    { scale: "-1" },
    { alignSelf: "center" },
    { display: "list-item" },
  ];
  const hostStyles: Record<string, string>[] = [
    { direction: "rtl" },
    { writingMode: "vertical-rl" },
    { textAlign: "center" },
    { textIndent: "-40px" },
    { display: "flex", justifyContent: "flex-end" },
    { display: "flex", flexDirection: "row-reverse" },
    { display: "flex", flexWrap: "wrap-reverse" },
    { display: "flex", alignItems: "center" },
    { display: "grid", alignContent: "end" },
  ];
  const cases = [
    ...pseudoStyles.map((pseudo) => ({ pseudo, host: {} })),
    ...hostStyles.map((host) => ({ pseudo: {}, host })),
  ];
  for (const { pseudo, host } of cases) {
    const document = new FakeDocument();
    const redacted = new FakeElement(document, "div", { "data-stave-redact": "" }, [box(40, 40, 44, 44)]);
    redacted.hostStyle = host;
    redacted.pseudoStyles["::before"] = { content: "\"1234\"", ...pseudo };
    document.documentElement.append(redacted);
    expect(() => measure(document), JSON.stringify({ pseudo, host })).toThrow(
      "Sensitive generated content cannot be measured",
    );
  }
});

test("keeps measuring generated content that stays at its element's start edge", () => {
  for (const pseudo of [{ position: "relative" }, { position: "relative", left: "0px" }, { display: "block", textAlign: "justify" }]) {
    const document = new FakeDocument();
    const redacted = new FakeElement(document, "div", { "data-stave-redact": "" }, [box(1, 1, 4, 2)]);
    redacted.hostStyle = { display: "flex", alignItems: "baseline" };
    redacted.pseudoStyles["::after"] = { content: "\"1234\"", ...pseudo };
    document.documentElement.append(redacted);
    expect(measure(document).rects).toEqual([{ x: 1, y: 1, width: 3, height: 1 }]);
  }
});

test("fails closed for a custom outside list marker but measures a plain one", () => {
  for (const [marker, host, fails] of [
    [{ content: "\"1234\"" }, {}, true],
    [{}, { listStyleType: "\"1234\"" }, true],
    [{}, {}, false],
    [{ content: "\"1234\"" }, { listStylePosition: "inside" }, false],
  ] as const) {
    const document = new FakeDocument();
    const item = new FakeElement(document, "li", { "data-stave-redact": "" }, [box(1, 1, 4, 2)]);
    item.hostStyle = { display: "list-item", ...host };
    item.pseudoStyles["::marker"] = { ...marker };
    document.documentElement.append(item);
    if (fails) expect(() => measure(document)).toThrow("Sensitive generated content cannot be measured");
    else expect(measure(document).rects).toEqual([{ x: 1, y: 1, width: 3, height: 1 }]);
  }
});

test("measures a nested redacted subtree once and skips boxes already covered", () => {
  const document = new FakeDocument();
  const inner = new FakeElement(document, "div", { "data-stave-redact": "" }, [box(2, 2, 4, 4)], [box(2, 2, 3, 3)]);
  const outer = new FakeElement(document, "section", { "data-stave-redact": "" }, [box(0, 0, 6, 6)]);
  document.documentElement.append(outer.append(inner));

  expect(measure(document).rects).toEqual([{ x: 0, y: 0, width: 6, height: 6 }]);
});

test("fails closed before capture when a sensitive subtree exceeds the descendant cap", async () => {
  const document = new FakeDocument();
  const redacted = new FakeElement(document, "ul", { "data-stave-redact": "" }, [box(0, 0, 4, 4)]);
  for (let index = 0; index <= LENS_REDACTION_MAX_SUBTREE_ELEMENTS; index++) {
    redacted.append(new FakeElement(document, "li", {}, [box(0, 0, 1, 1)]));
  }
  document.documentElement.append(redacted);
  expect(() => measure(document)).toThrow("Too many sensitive descendants");

  const capturePage = mock();
  const guest = {
    executeJavaScriptInIsolatedWorld: async () => measure(document),
    capturePage,
  } as unknown as WebContents;
  await expect(captureRedactedLensSurface(guest, () => {})).rejects.toThrow("could not measure sensitive regions");
  expect(capturePage).not.toHaveBeenCalled();
});
