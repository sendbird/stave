export function composerFontSize(size: number, minimal: boolean) {
  return size * (minimal ? 15 / 16 : 1);
}
