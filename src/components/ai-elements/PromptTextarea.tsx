import type { ComponentProps } from "react";
import { Textarea } from "@/components/aui/components/Textarea";
import { useAppStore } from "@/store/app.store";

/** Prompts and replies follow the conversation's font size, including in dialogs. */
export function PromptTextarea({ style, ...props }: ComponentProps<typeof Textarea>) {
  const fontSize = useAppStore((state) => state.settings.messageFontSize);
  return (
    <Textarea
      {...props}
      data-slot={props.controlOnly ? "textarea" : undefined}
      style={{ ...style, fontSize }}
    />
  );
}
