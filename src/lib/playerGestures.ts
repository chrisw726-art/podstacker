export type PlayerSwipe = {
  dx: number;
  dy: number;
  vy: number;
  numberActiveTouches?: number;
};

function isVertical(gesture: PlayerSwipe) {
  return Number.isFinite(gesture.dx) && Number.isFinite(gesture.dy) &&
    Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.35;
}

/** A tap or sideways drag must stay with the existing transport controls. */
export function shouldClaimPlayerSwipe(expanded: boolean, gesture: PlayerSwipe) {
  if ((gesture.numberActiveTouches ?? 1) !== 1 || !isVertical(gesture)) return false;
  return expanded ? gesture.dy >= 12 : gesture.dy <= -12;
}

/** Presentation only: this helper cannot seek, play, capture, or change the queue. */
export function expandedAfterPlayerSwipe(expanded: boolean, gesture: PlayerSwipe) {
  // React Native reports zero active touches when the final finger is released.
  if ((gesture.numberActiveTouches ?? 0) > 1 || !isVertical(gesture)) return expanded;
  const direction = expanded ? 1 : -1;
  const distance = gesture.dy * direction;
  const flick = distance >= 20 && Number.isFinite(gesture.vy) && gesture.vy * direction >= 0.65;
  return distance >= 48 || flick ? !expanded : expanded;
}
