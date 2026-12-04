type HorizontalGesture = { dx: number; dy: number; vx?: number };

// Only intentional rightward header swipes can leave a podcast. Vertical scrolling and taps stay put.
export function shouldClaimPodcastBackSwipe({ dx, dy }: HorizontalGesture): boolean {
  return dx > 18 && dx > Math.abs(dy) * 1.6;
}

export function shouldCompletePodcastBackSwipe(gesture: HorizontalGesture): boolean {
  return shouldClaimPodcastBackSwipe(gesture) && (gesture.dx >= 64 || (gesture.dx >= 32 && (gesture.vx ?? 0) >= 0.45));
}
