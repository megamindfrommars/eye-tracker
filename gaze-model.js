// Pure math for the eye tracker: no DOM, so it can be unit-tested in Node.

// MediaPipe Face Landmarker indices (478-point model with irises).
// "Right"/"left" are from the subject's point of view.
export const EYES = {
  right: { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468, irisRing: [469, 470, 471, 472] },
  left: { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473, irisRing: [474, 475, 476, 477] },
};
const NOSE_TIP = 1;

// MediaPipe blendshapes that describe where the eyes point, and blinks.
export const LOOK_SHAPES = [
  "eyeLookInLeft", "eyeLookOutLeft", "eyeLookUpLeft", "eyeLookDownLeft",
  "eyeLookInRight", "eyeLookOutRight", "eyeLookUpRight", "eyeLookDownRight",
];
export const BLINK_SHAPES = ["eyeBlinkLeft", "eyeBlinkRight"];

/** Turn MediaPipe's blendshape list into a { name: score } map. */
export function blendMap(categories) {
  const m = {};
  for (const c of categories ?? []) m[c.categoryName] = c.score;
  return m;
}

/**
 * Describe one eye: where the iris sits inside the eye opening.
 * Points are scaled to pixels (w, h) so the eye's aspect ratio is correct.
 * The iris centre is the average of its 5 landmarks, which is steadier than 1.
 */
export function eyeGeometry(lm, eye, w, h) {
  const P = (i) => ({ x: lm[i].x * w, y: lm[i].y * h });
  const a = P(eye.outer), b = P(eye.inner), t = P(eye.top), bo = P(eye.bottom);
  const irisPts = [eye.iris, ...eye.irisRing].map(P);
  const iris = {
    x: irisPts.reduce((s, p) => s + p.x, 0) / irisPts.length,
    y: irisPts.reduce((s, p) => s + p.y, 0) / irisPts.length,
  };

  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len; // along the eye
  const vx = -uy, vy = ux; // perpendicular to it

  const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
  return {
    // 0 = outer corner, 1 = inner corner
    x: ((iris.x - a.x) * ux + (iris.y - a.y) * uy) / len,
    // iris height relative to the line between the corners, in eye widths
    y: ((iris.x - midX) * vx + (iris.y - midY) * vy) / len,
    // iris to upper lid: the upper lid follows the eye when looking down
    lid: ((iris.x - t.x) * vx + (iris.y - t.y) * vy) / len,
    // eye aspect ratio (openness)
    ear: Math.hypot(t.x - bo.x, t.y - bo.y) / len,
    width: len,
  };
}

/**
 * Build the feature vector fed to the regression.
 * `matrix`: MediaPipe's 4x4 facial transformation matrix (column-major), or null.
 * `blend`: map from blendMap(), or {}.
 */
export function extractFeatures(lm, matrix, blend, w, h) {
  const r = eyeGeometry(lm, EYES.right, w, h);
  const l = eyeGeometry(lm, EYES.left, w, h);
  const gx = (r.x + (1 - l.x)) / 2; // mirror the left eye so both increase the same way
  const gy = (r.y + l.y) / 2;

  const yaw = matrix ? matrix[8] : 0;
  const pitch = matrix ? matrix[9] : 0;
  const roll = matrix ? matrix[1] : 0;
  const nose = lm[NOSE_TIP];
  const scale = (r.width + l.width) / 2 / w; // how close the face is

  const features = [
    r.x, r.y, l.x, l.y, r.lid, l.lid, r.ear, l.ear,
    gx * gx, gy * gy, gx * gy,
    ...LOOK_SHAPES.map((n) => blend[n] ?? 0),
    yaw, pitch, roll, nose.x, nose.y, scale,
  ];
  const blink = Math.max(blend.eyeBlinkLeft ?? 0, blend.eyeBlinkRight ?? 0);
  return { features, blink, head: { x: nose.x, y: nose.y, scale } };
}

/**
 * Clean the samples collected while looking at one target:
 * drop the first part (the eyes may still be arriving) and outliers.
 */
export function cleanSamples(samples, dropFirst = 0.2) {
  const s = samples.slice(Math.floor(samples.length * dropFirst));
  if (s.length < 5) return s;
  const key = (f) => [f[0] - f[2], f[1] + f[3]]; // horizontal and vertical iris position
  const med = (arr) => [...arr].sort((a, b) => a - b)[Math.floor(arr.length / 2)];
  const ks = s.map(key);
  const mx = med(ks.map((k) => k[0])), my = med(ks.map((k) => k[1]));
  const d = ks.map((k) => Math.hypot(k[0] - mx, k[1] - my));
  const mad = med(d) || 1e-9;
  return s.filter((_, i) => d[i] <= 3 * mad);
}

/** Solve A x = b by Gauss-Jordan elimination with partial pivoting (A is n×n). */
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / (M[i][i] || 1e-12));
}

const LAMBDAS = [0.01, 0.03, 0.1, 0.3, 1, 3, 10];

/**
 * Ridge regression from features to screen (x, y).
 * Features are standardised; the regularisation strength is chosen by
 * leave-one-target-out cross-validation, so it adapts to each person and camera.
 */
export class GazeModel {
  constructor() {
    this.trained = false;
    this.lambda = 1;
  }

  /** X: features, Y: [x, y] targets, groups: which target each sample belongs to. */
  fit(X, Y, groups, { crossValidate = true } = {}) {
    const n = X.length, d = X[0].length;
    this.mean = Array(d).fill(0);
    this.std = Array(d).fill(0);
    for (const x of X) x.forEach((v, j) => (this.mean[j] += v / n));
    for (const x of X) x.forEach((v, j) => (this.std[j] += (v - this.mean[j]) ** 2 / n));
    this.std = this.std.map((s) => Math.sqrt(s) || 1);
    const Z = X.map((x) => this.#z(x));

    const ids = [...new Set(groups)];
    if (crossValidate && ids.length >= 4) {
      let best = Infinity;
      for (const lam of LAMBDAS) {
        let err = 0;
        for (const g of ids) {
          const tr = Z.map((_, i) => i).filter((i) => groups[i] !== g);
          const te = Z.map((_, i) => i).filter((i) => groups[i] === g);
          const [wx, wy] = fitWeights(tr.map((i) => Z[i]), tr.map((i) => Y[i]), lam);
          for (const i of te) err += Math.hypot(dot(wx, Z[i]) - Y[i][0], dot(wy, Z[i]) - Y[i][1]);
        }
        err /= n;
        if (err < best) [best, this.lambda] = [err, lam];
      }
      this.cvError = best; // expected error on points it hasn't seen, in px
    }

    [this.wx, this.wy] = fitWeights(Z, Y, this.lambda);
    this.trained = true;
    return this.cvError;
  }

  #z(x) {
    return [1, ...x.map((v, j) => (v - this.mean[j]) / this.std[j])]; // leading 1 = bias
  }

  predict(x) {
    const z = this.#z(x);
    return [dot(this.wx, z), dot(this.wy, z)];
  }
}

const dot = (w, z) => w.reduce((s, wi, i) => s + wi * z[i], 0);

function fitWeights(Z, Y, lambda) {
  const n = Z.length, D = Z[0].length;
  const A = Array.from({ length: D }, () => Array(D).fill(0));
  const bx = Array(D).fill(0), by = Array(D).fill(0);
  for (let i = 0; i < n; i++) {
    const z = Z[i];
    for (let a = 0; a < D; a++) {
      bx[a] += z[a] * Y[i][0];
      by[a] += z[a] * Y[i][1];
      const za = z[a], row = A[a];
      for (let b = a; b < D; b++) row[b] += za * z[b];
    }
  }
  for (let a = 0; a < D; a++) for (let b = 0; b < a; b++) A[a][b] = A[b][a];
  for (let a = 1; a < D; a++) A[a][a] += lambda * n; // don't penalise the bias
  return [solve(A, bx), solve(A, by)];
}

/**
 * One Euro filter: smooths heavily while the gaze is steady (removes jitter)
 * and lightly while it moves fast (removes lag). `strength` is 0..1.
 */
export class GazeSmoother {
  constructor(strength = 0.75) {
    this.strength = strength;
    this.reset();
  }

  reset() {
    this.p = null;
    this.v = [0, 0];
    this.t = 0;
  }

  update(x, y, tMs = performance.now()) {
    if (!this.p) {
      this.p = [x, y];
      this.t = tMs;
      return this.p;
    }
    const dt = Math.max((tMs - this.t) / 1000, 1e-3);
    this.t = tMs;
    const minCutoff = 0.05 + 3 * (1 - this.strength) ** 2; // Hz
    const beta = 0.004;
    const alpha = (cutoff) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

    const raw = [(x - this.p[0]) / dt, (y - this.p[1]) / dt];
    const av = alpha(1);
    this.v = this.v.map((v, i) => v + av * (raw[i] - v));
    const speed = Math.hypot(...this.v);
    const a = alpha(minCutoff + beta * speed);
    this.p = [this.p[0] + a * (x - this.p[0]), this.p[1] + a * (y - this.p[1])];
    return this.p;
  }
}
