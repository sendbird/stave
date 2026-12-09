export function isLensFindShortcut(input: {
  code: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  isComposing: boolean;
}): boolean {
  return !input.isComposing && !input.alt && !input.shift &&
    (input.control || input.meta) &&
    (input.code === "KeyF" || input.key.toLowerCase() === "f");
}
