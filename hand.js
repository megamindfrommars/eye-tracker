// Hand tracking helpers (MediaPipe Hand Landmarker, 21 points per hand).

// Lines between landmarks, for drawing the hand skeleton.
export const HAND_BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4], // thumb
  [0, 5], [5, 6], [6, 7], [7, 8], // index
  [5, 9], [9, 10], [10, 11], [11, 12], // middle
  [9, 13], [13, 14], [14, 15], [15, 16], // ring
  [13, 17], [17, 18], [18, 19], [19, 20], [0, 17], // little finger + palm
];

export const THUMB_TIP = 4, INDEX_TIP = 8;
const WRIST = 0, MIDDLE_BASE = 9;

// Only the middle part of the camera image maps to the screen,
// so you can reach the screen edges without your hand leaving the frame.
const REACH = { x0: 0.2, x1: 0.8, y0: 0.15, y1: 0.7 };

/** Hand size in image units: wrist to the base of the middle finger. */
export function handSize(lm) {
  return Math.hypot(lm[WRIST].x - lm[MIDDLE_BASE].x, lm[WRIST].y - lm[MIDDLE_BASE].y) || 1e-6;
}

/**
 * Are thumb and index pinched together? Pass the previous answer:
 * two thresholds stop the pinch flickering at the boundary.
 */
export function isPinching(lm, wasPinching) {
  const gap = Math.hypot(lm[THUMB_TIP].x - lm[INDEX_TIP].x, lm[THUMB_TIP].y - lm[INDEX_TIP].y);
  const ratio = gap / handSize(lm);
  return wasPinching ? ratio < 0.45 : ratio < 0.3;
}

/** Point between thumb tip and index tip, in image coordinates (0..1). */
export function pinchPoint(lm) {
  return { x: (lm[THUMB_TIP].x + lm[INDEX_TIP].x) / 2, y: (lm[THUMB_TIP].y + lm[INDEX_TIP].y) / 2 };
}

let pinched = false;

/**
 * Screen position (0..1) of the index fingertip, mirrored like a selfie,
 * and whether thumb and index are pinched together.
 */
export function handPointer(lm) {
  pinched = isPinching(lm, pinched);

  const tip = lm[INDEX_TIP];
  const x = (1 - tip.x - REACH.x0) / (REACH.x1 - REACH.x0);
  const y = (tip.y - REACH.y0) / (REACH.y1 - REACH.y0);
  return { x: Math.min(1, Math.max(0, x)), y: Math.min(1, Math.max(0, y)), pinch: pinched };
}
