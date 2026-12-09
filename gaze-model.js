// Pure math for the eye tracker: no DOM, so it can be unit-tested in Node.

// MediaPipe Face Landmarker indices (478-point model with irises).
// "Right"/"left" are from the subject's point of view.
export const EYES = {
  right: { outer: 33, inner: 133, top: 159, bottom: 145, iris: 468, irisRing: [469, 470, 471, 472] },
  left: { outer: 263, inner: 362, top: 386, bottom: 374, iris: 473, irisRing: [474, 475, 476, 477] },
};
const NOSE_TIP = 1;

/**
 * Describe one eye: where the iris sits inside the eye opening, plus openness.
 * Points are scaled to pixels (w, h) so the eye's aspect ratio is correct.
 */
export function eyeGeometry(lm, eye, w, h) {
  const P = (i) => ({ x: lm[i].x * w, y: lm[i].y * h });
  const a = P(eye.outer), b = P(eye.inner), t = P(eye.top), bo = P(eye.bottom), iris = P(eye.iris);

  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len; // along the eye
  const vx = -uy, vy = ux; // perpendicular to it

  const midX = (t.x + bo.x) / 2, midY = (t.y + bo.y) / 2;
  return {
    // 0 = outer corner, 1 = inner corner
    x: ((iris.x - a.x) * ux + (iris.y - a.y) * uy) / len,
    // relative to the middle of the lids, in eye widths
    y: ((iris.x - midX) * vx + (iris.y - midY) * vy) / len,
    // eye aspect ratio: drops sharply during a blink
    ear: Math.hypot(t.x - bo.x, t.y - bo.y) / len,
  };
}

/**
 * Build the feature vector fed to the regression.
 * `matrix` is MediaPipe's 4x4 facial transformation matrix (column-major), or null.
 */
export function extractFeatures(lm, matrix, w, h) {
  const r = eyeGeometry(lm, EYES.right, w, h);
  const l = eyeGeometry(lm, EYES.left, w, h);
  const gx = (r.x + (1 - l.x)) / 2; // mirror the left eye so both increase the same way
  const gy = (r.y + l.y) / 2;

  // Head direction: forward axis of the rotation matrix (column 2).
  const yaw = matrix ? matrix[8] : 0;
  const pitch = matrix ? matrix[9] : 0;
  const nose = lm[NOSE_TIP];

  const features = [
    r.x, r.y, l.x, l.y,
    gx * gx, gy * gy, gx * gy,
    yaw, pitch,
    nose.x, nose.y,
  ];
  return { features, ear: (r.ear + l.ear) / 2, right: r, left: l };
}

/** Solve A x = b by Gaussian elimination with partial pivoting (A is n×n). */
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

/**
 * Ridge regression from features to screen (x, y).
 * Features are standardised first so one lambda suits all of them.
 */
export class GazeModel {
  constructor(lambda = 0.5) {
    this.lambda = lambda;
    this.trained = false;
  }

  fit(X, Y) {
    const n = X.length, d = X[0].length;
    this.mean = Array(d).fill(0);
    this.std = Array(d).fill(0);
    for (const x of X) x.forEach((v, j) => (this.mean[j] += v / n));
    for (const x of X) x.forEach((v, j) => (this.std[j] += (v - this.mean[j]) ** 2 / n));
    this.std = this.std.map((s) => Math.sqrt(s) || 1);

    const Z = X.map((x) => [1, ...this.#norm(x)]); // leading 1 = bias
    const D = d + 1;
    const ZtZ = Array.from({ length: D }, () => Array(D).fill(0));
    const ZtYx = Array(D).fill(0), ZtYy = Array(D).fill(0);
    Z.forEach((z, i) => {
      for (let a = 0; a < D; a++) {
        ZtYx[a] += z[a] * Y[i][0];
        ZtYy[a] += z[a] * Y[i][1];
        for (let b = 0; b < D; b++) ZtZ[a][b] += z[a] * z[b];
      }
    });
    for (let a = 1; a < D; a++) ZtZ[a][a] += this.lambda * n / 100; // don't penalise bias

    this.wx = solve(ZtZ, ZtYx);
    this.wy = solve(ZtZ, ZtYy);
    this.trained = true;

    const errs = X.map((x, i) => {
      const [px, py] = this.predict(x);
      return Math.hypot(px - Y[i][0], py - Y[i][1]);
    });
    return errs.reduce((s, e) => s + e, 0) / errs.length; // mean training error, px
  }

  #norm(x) {
    return x.map((v, j) => (v - this.mean[j]) / this.std[j]);
  }

  predict(x) {
    const z = [1, ...this.#norm(x)];
    const dot = (w) => w.reduce((s, wi, i) => s + wi * z[i], 0);
    return [dot(this.wx), dot(this.wy)];
  }
}

/**
 * Smooths the gaze point. Small jitter is smoothed heavily; big jumps
 * (saccades, when the eye snaps to a new spot) pass through quickly.
 */
export class GazeSmoother {
  constructor(strength = 0.75, jumpPx = 150) {
    this.strength = strength;
    this.jumpPx = jumpPx;
    this.p = null;
  }

  update(x, y) {
    if (!this.p) return (this.p = [x, y]);
    const dist = Math.hypot(x - this.p[0], y - this.p[1]);
    const k = dist > this.jumpPx ? this.strength * 0.3 : this.strength;
    this.p = [this.p[0] * k + x * (1 - k), this.p[1] * k + y * (1 - k)];
    return this.p;
  }

  reset() {
    this.p = null;
  }
}
