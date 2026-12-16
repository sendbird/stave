import { expect, test } from "bun:test";
import { changedReviewNotes, reviewFingerprint, type TarsReviewNote } from "../src/lib/tars/review-notes";

const diff = { ok: true, oldContent: "before", newContent: "after", stderr: "" };
async function note(id: string): Promise<TarsReviewNote> {
  return {
    id, file: { cwd: "/tmp/project", path: "src/index.ts", baseSha: "a".repeat(40) },
    head: null, quote: "after", comment: "Check this",
    fingerprint: await reviewFingerprint(diff.oldContent, diff.newContent),
  };
}

test("validate both sides, reading each reviewed file just once per check", async () => {
  const first = await note("first");
  const second = await note("second");
  const other = { ...await note("other"), file: { ...first.file, cwd: "/tmp/other" } };
  let calls = 0;
  const changed = await changedReviewNotes([first, second, other], async file => {
    calls++;
    return file.cwd === other.file.cwd ? { ...diff, oldContent: "new base" } : diff;
  });
  expect(calls).toBe(2);
  expect([...changed]).toEqual(["other"]);
});

test("a missing reader, failure, binary file or edit blocks sending the affected review", async () => {
  const notes = [await note("review")];
  expect([...(await changedReviewNotes(notes))]).toEqual(["review"]);
  for (const read of [
    async () => { throw new Error("cannot read"); },
    async () => ({ ...diff, ok: false }),
    async () => ({ ...diff, binary: true }),
    async () => ({ ...diff, newContent: "edited" }),
  ]) expect([...(await changedReviewNotes(notes, read))]).toEqual(["review"]);
});
