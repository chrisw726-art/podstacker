export type SeekGesture = { dx: number; dy: number; numberActiveTouches?: number };
export function shouldClaimSeekDrag(gesture: SeekGesture): boolean {
  return (gesture.numberActiveTouches ?? 1) === 1 &&
    Number.isFinite(gesture.dx) && Number.isFinite(gesture.dy) &&
    Math.abs(gesture.dx) > 4 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.4;
}
export function seekPositionForX(x: number, width: number, duration: number): number | null {
  if (![x, width, duration].every(Number.isFinite) || width <= 0 || duration <= 0) return null;
  return Math.min(1, Math.max(0, x / width)) * duration;
}
