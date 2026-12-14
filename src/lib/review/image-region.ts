export type Point = { x: number; y: number };

export function imageRegion(start: Point, end: Point, width: number, height: number) {
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n)));
  const x = clamp(Math.min(start.x, end.x), width);
  const y = clamp(Math.min(start.y, end.y), height);
  return { x, y, width: clamp(Math.max(start.x, end.x), width) - x, height: clamp(Math.max(start.y, end.y), height) - y };
}
