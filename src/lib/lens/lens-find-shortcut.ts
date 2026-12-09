type LensFindKeyInput = {
  code: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  isComposing: boolean;
};

export type LensFindShortcutPayload = {
  workspaceId: string;
  lensSessionId: string;
  action: "open" | "dismiss";
};

export function isLensFindShortcut(input: LensFindKeyInput, isMac: boolean): boolean {
  const primary = isMac ? input.meta && !input.control : input.control && !input.meta;
  return !input.isComposing && !input.alt && !input.shift &&
    primary &&
    (input.code === "KeyF" || input.key.toLowerCase() === "f");
}

export function isLensFindDismissShortcut(input: LensFindKeyInput): boolean {
  return input.key === "Escape" &&
    !input.isComposing && !input.alt && !input.shift && !input.control && !input.meta;
}
