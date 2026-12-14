import { expect, test } from "bun:test";
import { flushComposers, registerComposerFlush } from "../src/store/composer-flush";
import { draftHasContent, quoteMessage, rememberChoice, resolveChoice, workingCopy } from "../src/components/session/composer-tools";

test("quit flush commits each mounted draft before taking a snapshot", () => {
  const records: string[] = [];
  const offA = registerComposerFlush(() => records.push("A"));
  const offB = registerComposerFlush(() => records.push("한"));
  offA();
  flushComposers();
  offB();
  flushComposers();
  expect(records).toEqual(["한"]);
});

test("parked draft carries unsaved content and attachments but no runtime or queue", () => {
  const copy = workingCopy({
    text: "old", attachments: [], attachedFilePaths: ["a.ts"],
    runtimeOverrides: { boundSecretIds: ["example"] }, queuedTurns: [],
    promptBatch: [{id:"a", createdAt:"now", content:"quote"}],
  }, "한국어");
  expect(copy).toEqual({ text: "한국어", attachments: [], attachedFilePaths: ["a.ts"],
    promptBatch: [{id:"a", createdAt:"now", content:"quote"}] });
  expect(draftHasContent({...copy, text: "", promptBatch: undefined})).toBe(true);
  expect(draftHasContent({...copy, text: "", promptBatch: undefined, attachedFilePaths: []})).toBe(false);
});

test("recent combinations remain distinct, bounded and never fall back silently", () => {
  const option = {key:"key", model:"A", label:"Alpha", providerId:"codex" as const, available:true, supportedEfforts:["high"]};
  const a = {model:"A",effort:"high" as const};
  const choices = rememberChoice([{model:"B"},a,{model:"A",effort:"low"},{model:"C"}], a);
  expect(choices).toEqual([a,{model:"B"},{model:"A",effort:"low"}]);
  expect(resolveChoice(a,[option])?.selection).toBe(option);
  expect(resolveChoice(a,[{...option, available:false}])).toBeUndefined();
  expect(resolveChoice({model:"A",effort:"low"},[option])).toBeUndefined();
  expect(resolveChoice(a,[])).toBeUndefined();
});

test("each selected paragraph retains its source and stays quoted across newlines", () => {
  expect(quoteMessage("Review · m1","A\r\n\nB")).toBe("> Review · m1\n> A\n> \n> B");
});
