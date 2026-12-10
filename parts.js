// Body-part labelling: which part of you is each camera pixel?
// Combines MediaPipe face landmarks (exact face features) with the selfie
// multiclass segmenter (hair / face skin / body skin / clothes / background)
// and hand tracking. No DOM, so it can be tested in Node.

export const PART = {
  BACKGROUND: 0, HAIR: 1, FOREHEAD: 2, EYEBROWS: 3, EYES: 4, NOSE: 5,
  LEFT_CHEEK: 6, RIGHT_CHEEK: 7, MOUTH: 8, CHIN: 9, LEFT_EAR: 10, RIGHT_EAR: 11,
  NECK: 12, BODY: 13, CLOTHES: 14, HANDS: 15, ACCESSORIES: 16, FACE: 17,
};

// Names and colours, indexed by PART id. "Left"/"right" are your own left and right.
export const PART_INFO = [
  { name: "Background", color: [0, 0, 0] },
  { name: "Hair", color: [139, 87, 42] },
  { name: "Forehead", color: [255, 214, 102] },
  { name: "Eyebrows", color: [90, 60, 40] },
  { name: "Eyes", color: [64, 196, 255] },
  { name: "Nose", color: [255, 99, 71] },
  { name: "Left cheek", color: [255, 145, 200] },
  { name: "Right cheek", color: [200, 120, 255] },
  { name: "Mouth", color: [230, 30, 90] },
  { name: "Chin", color: [255, 170, 60] },
  { name: "Left ear", color: [60, 220, 140] },
  { name: "Right ear", color: [30, 160, 110] },
  { name: "Neck", color: [0, 200, 200] },
  { name: "Arms & body", color: [170, 220, 60] },
  { name: "Clothes", color: [80, 110, 220] },
  { name: "Hands", color: [255, 240, 60] },
  { name: "Accessories", color: [180, 180, 180] },
  { name: "Face", color: [255, 200, 150] },
];

// Selfie multiclass segmenter classes.
export const SEG = { BACKGROUND: 0, HAIR: 1, BODY_SKIN: 2, FACE_SKIN: 3, CLOTHES: 4, OTHER: 5 };

// MediaPipe face mesh landmark indices.
export const FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378,
  400, 377, 152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109];
const LIPS = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const BROW_RIGHT = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
const BROW_LEFT = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];
const BROW_TOPS = [70, 63, 105, 66, 107, 300, 293, 334, 296, 336];
const NOSE_BRIDGE = 168, NOSE_BASE = 2, LIP_TOP = 0, LIP_BOTTOM = 17, CHIN_TIP = 152;
const NOSE_TIP = 4, NOSE_WINGS = [129, 358]; // the tip, and the outer edge of each nostril

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];

/** Is point p inside polygon poly (list of [x, y])? */
export function inPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function bbox(poly) {
  const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
  for (const [x, y] of poly) {
    b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x);
    b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y);
  }
  return b;
}

/**
 * Face geometry for one frame. Points are in "A-space": x times the image
 * aspect ratio, y from 0 (top) to 1. `uv(p)` gives face coordinates:
 * u across the face (positive = your left), v down the face,
 * both in units of the distance between your eyes, centred between the eyes.
 */
export function faceFrame(lm, aspect) {
  const P = (i) => [lm[i].x * aspect, lm[i].y];
  const mean = (ids) => {
    const s = ids.reduce((acc, i) => [acc[0] + lm[i].x * aspect, acc[1] + lm[i].y], [0, 0]);
    return [s[0] / ids.length, s[1] / ids.length];
  };
  const eyeR = mean([33, 133]), eyeL = mean([263, 362]);
  const mid = [(eyeR[0] + eyeL[0]) / 2, (eyeR[1] + eyeL[1]) / 2];
  const d = sub(eyeL, eyeR);
  const D = Math.hypot(d[0], d[1]) || 1e-6;
  const ex = [d[0] / D, d[1] / D], ey = [-ex[1], ex[0]];
  const uv = (p) => {
    const q = sub(p, mid);
    return [dot(q, ex) / D, dot(q, ey) / D];
  };
  const toA = (u, vv) => [mid[0] + (ex[0] * u + ey[0] * vv) * D, mid[1] + (ex[1] * u + ey[1] * vv) * D];
  const v = (i) => uv(P(i))[1];
  const oval = FACE_OVAL.map(P);
  return {
    uv,
    toA,
    D,
    angle: Math.atan2(ex[1], ex[0]),
    oval,
    ovalBox: bbox(oval),
    lips: LIPS.map(P),
    brows: [BROW_RIGHT.map(P), BROW_LEFT.map(P)],
    vBrowTop: Math.min(...BROW_TOPS.map(v)),
    vBridge: v(NOSE_BRIDGE),
    vNoseBase: v(NOSE_BASE),
    vNoseTip: v(NOSE_TIP),
    noseHalf: Math.max(0.3, (uv(P(NOSE_WINGS[1]))[0] - uv(P(NOSE_WINGS[0]))[0]) / 2 + 0.03), // half the width at the nostrils
    vLipTop: v(LIP_TOP),
    vLipBottom: v(LIP_BOTTOM),
    vChin: v(CHIN_TIP),
  };
}

/** Is p (A-space) inside the face outline? */
export function inFace(p, g) {
  const b = g.ovalBox;
  return p[0] >= b.x0 && p[0] <= b.x1 && p[1] >= b.y0 && p[1] <= b.y1 && inPoly(p, g.oval);
}

/** Which face part is point p, which must be inside the face outline? */
export function classifyFace(p, g) {
  const [u, v] = g.uv(p);
  // Each eye: an ellipse around it (eyes sit at u = ±0.5, v = 0).
  if (((Math.abs(u) - 0.5) / 0.27) ** 2 + (v / 0.15) ** 2 < 1) return PART.EYES;
  if (inPoly(p, g.lips)) return PART.MOUTH;
  if (inPoly(p, g.brows[0]) || inPoly(p, g.brows[1])) return PART.EYEBROWS;
  if (v < g.vBrowTop) return PART.FOREHEAD;
  if (v < g.vBridge && Math.abs(u) < 0.3) return PART.FOREHEAD; // between the eyebrows
  if (v >= g.vBridge && v < g.vNoseBase + 0.03) {
    const t = (v - g.vBridge) / (g.vNoseBase - g.vBridge || 1);
    if (Math.abs(u) < 0.07 + 0.22 * t) return PART.NOSE; // narrow at the top, wide at the nostrils
  }
  if (v >= g.vNoseBase && v < g.vLipTop + 0.05 && Math.abs(u) < 0.4) return PART.MOUTH; // above the lips
  if (v > g.vLipBottom && Math.abs(u) < 0.55) return PART.CHIN;
  return u > 0 ? PART.LEFT_CHEEK : PART.RIGHT_CHEEK;
}

// Parts that should keep their shape when the skin around them is pulled.
export const STIFF_PARTS = [PART.EYES, PART.MOUTH, PART.NOSE];
// Stiff eye area: the eye plus its lids, a bit bigger than the "Eyes" label.
const EYE_RX = 0.32, EYE_RY = 0.21; // ellipse radii, in eye distances
const noseHalfWidth = (v, g) => 0.07 + 0.22 * ((v - g.vBridge) / (g.vNoseBase - g.vBridge || 1));

/** Is p on a stiff part (eyes, lips, nose)? Returns that part's id, or null. */
export function stiffPartAt(p, g) {
  const [u, v] = g.uv(p);
  if (((Math.abs(u) - 0.5) / EYE_RX) ** 2 + (v / EYE_RY) ** 2 < 1) return PART.EYES;
  if (inPoly(p, g.lips)) return PART.MOUTH;
  if (v >= g.vBridge && v < g.vNoseBase + 0.03 && Math.abs(u) < noseHalfWidth(v, g)) return PART.NOSE;
  return null;
}

/** Shapes of the stiff parts in A-space, for drawing: { part, ellipse } or { part, poly }. */
export function stiffShapes(g) {
  const vb = g.vNoseBase + 0.03;
  return [
    { part: PART.EYES, ellipse: { c: g.toA(-0.5, 0), rx: EYE_RX * g.D, ry: EYE_RY * g.D, angle: g.angle } },
    { part: PART.EYES, ellipse: { c: g.toA(0.5, 0), rx: EYE_RX * g.D, ry: EYE_RY * g.D, angle: g.angle } },
    { part: PART.MOUTH, poly: g.lips },
    { part: PART.NOSE, poly: [g.toA(-0.07, g.vBridge), g.toA(0.07, g.vBridge),
      g.toA(noseHalfWidth(vb, g), vb), g.toA(-noseHalfWidth(vb, g), vb)] },
  ];
}

/**
 * The part of the nose that moves in one piece when it is pulled, as an
 * ellipse in face coordinates: the tip, the wings beside it and the nostrils.
 * `lift` raises the top edge. `up` (0..1) leaves the nostrils out: pulled
 * upward they stay attached to the lip and stretch.
 */
export function noseBlock(g, lift = 0, up = 0) {
  const top = g.vNoseTip - 0.17 - lift;
  const bottom = g.vNoseBase + 0.03 + up * (g.vNoseTip + 0.1 - g.vNoseBase - 0.03);
  return { u: 0, v: (top + bottom) / 2, ru: g.noseHalf, rv: (bottom - top) / 2 };
}

/** Is p on the lower half of the nose, or close enough that a pinch there takes hold of it? */
export function onNose(p, g) {
  const [u, v] = g.uv(p);
  return (u / (1.05 * g.noseHalf)) ** 2 + ((v - g.vNoseTip) / 0.24) ** 2 < 1;
}

/** Is p above the top of the nose bridge, where the nose is fixed to the skull? */
export const aboveNose = (p, g) => g.uv(p)[1] < g.vBridge - 0.15;

/** Label for a pixel outside the face outline, from the segmenter's class. */
function classifyOutside(seg, p, g) {
  switch (seg) {
    case SEG.HAIR: return PART.HAIR;
    case SEG.CLOTHES: return PART.CLOTHES;
    case SEG.OTHER: return PART.ACCESSORIES;
    case SEG.FACE_SKIN: {
      if (!g) return PART.FACE;
      const [u, v] = g.uv(p);
      if (v < g.vBrowTop) return PART.FOREHEAD; // above the outline, below the hair
      if (v > g.vChin - 0.1) return PART.NECK;
      const left = u > 0;
      if (v > g.vNoseBase + 0.35) return left ? PART.LEFT_CHEEK : PART.RIGHT_CHEEK; // jaw edge, below the ears
      return left ? PART.LEFT_EAR : PART.RIGHT_EAR; // face skin beside the face at ear height = ears
    }
    case SEG.BODY_SKIN: {
      if (!g) return PART.BODY;
      const [u, v] = g.uv(p);
      return v > g.vChin - 0.3 && v < g.vChin + 2.5 && Math.abs(u) < 1.3 ? PART.NECK : PART.BODY;
    }
    default: return PART.BACKGROUND;
  }
}

/**
 * Label every pixel of a W×H grid covering the camera image.
 * seg: segmenter classes per pixel (or null); hand: 1 where a hand is (or null);
 * geom: faceFrame() result (or null when no face).
 * Returns { labels, under } where `under` ignores hands (what's behind your fingers).
 */
export function labelImage({ W, H, aspect, seg, hand, geom }) {
  const labels = new Uint8Array(W * H), under = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    const py = (y + 0.5) / H;
    for (let x = 0; x < W; x++) {
      const i = y * W + x, p = [((x + 0.5) / W) * aspect, py];
      const s = seg ? seg[i] : SEG.BACKGROUND;
      let L;
      if (geom && inFace(p, geom)) {
        if (s === SEG.HAIR) L = PART.HAIR; // fringe over the forehead
        else if (s === SEG.OTHER) L = PART.ACCESSORIES; // glasses
        else L = classifyFace(p, geom);
      } else {
        L = classifyOutside(s, p, geom);
      }
      under[i] = L;
      labels[i] = hand && hand[i] ? PART.HANDS : L;
    }
  }
  return { labels, under };
}
