/**
 * Whether a short Tars reply declines without a reason or a way on ("I can't
 * help with that.", "죄송하지만 답변하기 어렵습니다."), so the conversation can
 * offer the next step itself. It only decides whether a hint appears under
 * the reply: the answer is kept either way, so a phrasing it misses or a
 * status it over-reads costs a hint, never the answer.
 *
 * Read structurally, not as a list of fixed sentences: a decline marker, no
 * reason, alternative, offer or question, and a reply short enough to be only
 * that. Typographic apostrophes and full-width characters are folded first.
 */

const MAX_CHARS = 160;

// i18n-ignore: model output patterns, never rendered as product copy
const DECLINE_EN = /\b(?:can't|cannot|can not|couldn't|could not|unable to|not able to|won't be able|not allowed to|not possible|no way to|not in a position to)\b/i;
// i18n-ignore: model output patterns, never rendered as product copy
const DECLINE_KO = /수\s*(?:가\s*)?없|어렵|어려워|어려운|못\s*(?:하|해|합|드|했|할)|불가|곤란|힘들|힘듭/;
/** A reason, an alternative, an offer or a question: any of them gives the user a way on. */
// i18n-ignore: model output patterns, never rendered as product copy
const WAY_ON_EN = /\?|\b(?:because|since|due to|as (?:it|this|that|the)|instead|you (?:can|could|may|might|need|should)|try|if you|please|let me|i can (?!not\b)|i could (?!not\b)|i'll|i will|i'd|would you|do you want|shall i|once|until|unless)\b/i;
// i18n-ignore: model output patterns, never rendered as product copy
const WAY_ON_KO = /대신|때문|니까|므로|어서 |해서 |주세요|보세요|하시면|으시면|면\s|라면|수\s*(?:가\s*)?있|가능합니다|알려|원하시면|드릴게요|드리겠습니다|하겠습니다|할게요|볼게요/;

function fold(text: string): string {
  return text.normalize("NFKC").replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim();
}

export function tarsReplyLacksNextStep(reply: string): boolean {
  const text = fold(reply);
  if (!text || text.length > MAX_CHARS) return false;
  if (!DECLINE_EN.test(text) && !DECLINE_KO.test(text)) return false;
  return !WAY_ON_EN.test(text) && !WAY_ON_KO.test(text);
}
