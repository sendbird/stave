import { useLayoutEffect, useState } from "react";
import { PromptInput } from "@/components/ai-elements/prompt-input";
import { CodeBlock, CodeBlockHeader, CodeBlockCopyButton } from "@/components/ai-elements/code-block";
import { CollapsibleResponse } from "@/components/ai-elements/collapsible-response";
import { useAppStore } from "@/store/app.store";
import { applyThemeClass } from "@/lib/themes/apply";

// i18n-ignore: Dev-only fixture content.
export function ReaderSizingPreview() {
  const params = new URLSearchParams(location.search);
  useLayoutEffect(() => {
    applyThemeClass({ enabled: params.get("theme") === "dark" });
    useAppStore.setState((state) => ({ settings: { ...state.settings, messageCodeFontSize: 18, messageFontSize: Number(params.get("size") ?? 20) } }));
  }, []);
  const [value, setValue] = useState("Reader text 한국어");
  const model = { key: "preview", providerId: "codex" as const, model: "preview", label: "Preview", available: true };
  if (params.has("panel")) return <CollapsibleResponse text={"Reader text 한국어\n\n```\necho hello\n```"} />;
  return <>
    <CodeBlock code={'echo "hello"\ntrue false 123'} language={params.get("language") ?? undefined}>
      <CodeBlockHeader><CodeBlockCopyButton /></CodeBlockHeader>
    </CodeBlock>
    <PromptInput value={value} onValueChange={setValue} minimal={params.has("minimal")}
      selectedModel={model} modelOptions={[model]} attachedFilePaths={[]}
      onModelSelect={() => {}} onAttachFilesChange={() => {}} onSubmit={() => {}} />
  </>;
}
