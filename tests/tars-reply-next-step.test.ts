import { describe, expect, test } from "bun:test";
import { tarsReplyLacksNextStep } from "../src/lib/tars/reply-next-step";

describe("a reply that declines without a way on", () => {
  test.each([
    ["I could not decide.", "en"],
    ["I can’t help with that.", "typographic apostrophe"],
    ["Sorry, but I can't help with that.", "apology with but"],
    ["I'm not able to help with this one.", "other phrasing"],
    ["I can't deploy.", "names the subject, still no reason or way on"],
    ["Ｉ ｃａｎ’ｔ ｈｅｌｐ．", "full-width"],
    ["죄송하지만 답변하기 어렵습니다.", "ko"],
    ["도와드릴 수 없습니다.", "ko"],
    ["이 요청은 처리할 수 없습니다.", "ko"],
  ])("gets a hint: %s (%s)", (reply) => {
    expect(tarsReplyLacksNextStep(reply)).toBe(true);
  });

  test.each([
    ["I can't merge pull requests, but I can open the review for you.", "offers a way on"],
    ["I can't do that because merging is yours to approve.", "gives a reason"],
    ["I can't tell which one you mean. Which repository?", "asks"],
    ["결정할 수 없습니다. 어느 저장소인지 알려 주세요.", "asks, ko"],
    ["배포는 못 하지만 PR은 만들 수 있습니다.", "offers, ko"],
    ["지금 진행 중인 작업은 없습니다.", "a status, not a decline"],
    ["Done. The release check passed.", "an answer"],
    ["", "empty"],
  ])("gets none: %s (%s)", (reply) => {
    expect(tarsReplyLacksNextStep(reply)).toBe(false);
  });

  test("a long reply is an answer, whatever it declines", () => {
    expect(tarsReplyLacksNextStep(`I can't help with that. ${"The details follow. ".repeat(12)}`)).toBe(false);
  });
});
