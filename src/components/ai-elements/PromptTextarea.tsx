import type { ComponentProps } from "react";
import { Textarea } from "@/components/aui/components/Textarea";
import { useAppStore } from "@/store/app.store";

/**
 * A reply typed beside the conversation follows its font size, like the composer.
 * Form fields in dialogs, settings and panels use the plain Textarea's control size.
 */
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
