import { expect, test } from "bun:test";
import {
  consumeLensSyntheticInput,
  withLensSyntheticInput,
} from "../electron/main/browser/browser-synthetic-input";

test("an agent click owns only its own mouse down while the CDP command waits", async () => {
  let release!: () => void;
  const delivered = new Promise<void>((resolve) => { release = resolve; });
  const click = withLensSyntheticInput(7, ["mouseDown"], () => delivered);

  // The agent's mouse down is claimed; the user's click in the same wait is not.
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(true);
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(false);
  // Another guest's input is never the agent's.
  expect(consumeLensSyntheticInput(8, "mouseDown")).toBe(false);
  release();
  await click;
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(false);
});

test("an unclaimed expectation lapses when its command settles, even on failure", async () => {
  await expect(withLensSyntheticInput(7, ["mouseDown"], async () => {
    throw new Error("detached");
  })).rejects.toThrow("detached");
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(false);

  // Overlapping commands each own one event; one settling keeps the other's.
  let releaseFirst!: () => void;
  const first = withLensSyntheticInput(7, ["mouseDown"], () => new Promise<void>((resolve) => { releaseFirst = resolve; }));
  let releaseSecond!: () => void;
  const second = withLensSyntheticInput(7, ["mouseDown"], () => new Promise<void>((resolve) => { releaseSecond = resolve; }));
  releaseFirst();
  await first;
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(true);
  expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(false);
  releaseSecond();
  await second;
});

test("text insertion claims no input events", async () => {
  await withLensSyntheticInput(7, [], async () => {
    expect(consumeLensSyntheticInput(7, "mouseDown")).toBe(false);
  });
});
