import type { GalleryItem } from "@/components/ai-elements/conversation-media";
import { i18n } from "@/i18n";
import { collectReplyToolImages, type ToolOutputImage } from "@/lib/tool-images/tool-images";
import type { ChatMessage, ImageContextPart } from "@/types/chat";

export function attachedImage(messageId: string, part: ImageContextPart): GalleryItem {
  return { messageId, key: part, name: part.label, src: part.dataUrl };
}

export function toolImage(messageId: string, image: ToolOutputImage, number: number): GalleryItem {
  const name = i18n.t("session:toolOutputImages.label", { index: number });
  const key = image.kind === "stored" ? number + ":" + image.imageId : String(number);
  if (image.kind === "inline") return { messageId, key, name, src: image.dataUrl };
  return { messageId, key, name, read: async () => {
    const result = await window.api?.toolImages?.read?.({ imageId: image.imageId });
    return result?.ok ? result.dataUrl : null;
  } };
}

/** Follow rendered message order, including virtual rows, without duplicating trace thumbnails. */
export function taskMedia(messages: readonly ChatMessage[]): GalleryItem[] {
  const items: GalleryItem[] = [];
  for (const message of messages) {
    if (message.agentRunPrompt?.assignment) continue;
    const parts = message.displayParts?.length ? message.displayParts : message.parts;
    for (const part of parts) {
      if (part.type === "image_context") items.push(attachedImage(message.id, part));
    }
    if (message.role !== "assistant") continue;
    for (const entry of collectReplyToolImages(parts)) {
      items.push(toolImage(message.id, entry.image, entry.number));
    }
  }
  return items;
}
