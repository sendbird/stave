import * as stylex from "@stylexjs/stylex";
import { vars } from "@/components/aui/tokens/tokens.stylex";
import { chatType } from "@/components/ai-elements/chat-type.stylex";

/**
 * What an agent's request card adds to the decision card it is built from
 * (`tars-decision.styles.ts`): the line naming who asks with the link to
 * their task, the stack of several questions, and the typed answer's size.
 */
export const tarsAgentRequestStyles = stylex.create({
  /** Who asks and for which work, then the link to the task that asked; the link wraps under the words when the column is narrow. */
  source: { display: "flex", flexWrap: "wrap", alignItems: "center", columnGap: vars["--aui-space-8"], rowGap: vars["--aui-space-4"] },
  sourceText: { minWidth: 0, overflowWrap: "anywhere" },
  sourceLink: { flexShrink: 0 },
  questions: { display: "flex", flexDirection: "column", gap: vars["--aui-space-12"], minWidth: 0 },
  question: { display: "flex", flexDirection: "column", gap: vars["--aui-space-8"], minWidth: 0 },
  /** One of several questions, at the card's secondary size under the card's own title. */
  questionText: { margin: 0, minWidth: 0, color: vars["--aui-color-text"], fontSize: chatType["--chat-type-secondary"],
    lineHeight: chatType["--chat-type-secondary-leading"], fontWeight: vars["--aui-font-weight-medium"], overflowWrap: "anywhere" },
  /** The typed answer in the options' row reads at the row's size. */
  inlineField: { fontSize: "inherit", lineHeight: chatType["--chat-type-secondary-leading"] },
});
