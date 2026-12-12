export type Tap = { clientX: number; clientY: number; timeStamp: number };

// The first tap can open the stock sheet before the second tap arrives.
// Compare viewport coordinates and event timestamps across both targets.
export function isDoubleTap(previous: Tap | null, current: Tap) {
  if (!previous) return false;
  const elapsed = current.timeStamp - previous.timeStamp;
  return elapsed > 0 && elapsed < 320 &&
    Math.hypot(current.clientX - previous.clientX, current.clientY - previous.clientY) < 32;
}
