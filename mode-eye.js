// Eye tracking: where on the screen you are looking, from the webcam.
// Calibrate by following a target; a small model then maps eye features to
// screen positions. Test accuracy measures how far off it is.

import { $, video, detect, loadModel, models, say, setReading, toScreen, octx, clearOverlay, sizeCanvas, sleep, foldDock, dockFolded, testNote } from "./core.js?v=16";
import { EYES, blendMap, extractFeatures, cleanSamples, GazeModel, GazeSmoother } from "./gaze-model.js?v=16";
import { HAND_BONES, handPointer } from "./hand.js?v=16";

// A blink is a blink score well above your normal resting score.
// Resting scores differ per face (and rise when looking down), so it adapts.
const BLINK_MIN = 0.5, BLINK_MARGIN = 0.3;
const SETTLE_MS = 800; // time to let the eyes land on a target before sampling
const SAMPLE_MS = 1200; // how long to sample each target
const MAX_CLICK_POINTS = 40; // how many click-calibration points to remember

const RED = "#d4202c", WHITE = "#fff", INK = "#121314";

const heat = $("heatmap"), hctx = heat.getContext("2d");
const zoom = $("eyeZoom"), zctx = zoom.getContext("2d");
const gazeEl = $("gaze"), targetEl = $("target"), handEl = $("hand");

let active = false;
let latest = null; // most recent face result or null when no face
let recent = []; // last ~0.6 s of open-eye features, for click learning
let collector = null; // array that calibration pushes samples into
let busy = false; // calibrating or testing
let cancelled = false; // Esc was pressed during a run
let showingResults = false; // test results are on screen
let heatUsed = false; // something is drawn on the heatmap
let dockWasFolded = false; // how the dock was before test results took over the screen
let blinkCount = 0, wasClosed = false, blinkBase = 0.2;
let closedFrames = 0, openFrames = 0; // counted during calibration
let handLoading = false, pinching = false;

// Training data, kept so click-calibration can add to it.
const calib = { X: [], Y: [], groups: [], clickIds: [], head: null };
let clickN = 0;

const model = new GazeModel();
const smoother = new GazeSmoother(+$("rngSmooth").value);
const handSmoother = new GazeSmoother(0.6);

const status = (html) => say("eye", html);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

targetEl.style.setProperty("--sample", `${SAMPLE_MS}ms`);
sizeCanvas(heat, hctx);
addEventListener("resize", () => {
  sizeCanvas(heat, hctx); // clears the map, as it no longer lines up
  if (showingResults) foldDock(dockWasFolded);
  showingResults = heatUsed = false;
  lights();
});

// ---------- Opening and closing the instrument ----------

function enter() {
  active = true;
  toggleButtons(!busy);
  gazeEl.hidden = !model.trained;
  if (!model.trained) status("Sit an arm's length away with light on your face, then press <b>Calibrate</b>.");
  if ($("chkHand").checked) loadHands();
  lights();
}

function leave() {
  if (showingResults) clearMap(); // test results do not follow to another instrument
  active = false;
  if (busy) cancelled = true;
  gazeEl.hidden = handEl.hidden = true;
  clearOverlay();
  lights();
}

/** The camera dims while a test runs or its results show, and a little under the heatmap. */
function lights() {
  const down = active && (busy || showingResults);
  document.body.classList.toggle("lights-down", down);
  document.body.classList.toggle("lights-half", active && !down && $("chkHeatmap").checked);
  document.body.classList.toggle("testing", active && busy);
  document.body.classList.toggle("results", active && showingResults);
  $("btnClearMap").disabled = !(heatUsed || showingResults);
}

async function loadHands() {
  if (models.hands || handLoading) return;
  handLoading = true;
  try {
    await loadModel("hands");
  } catch (err) {
    console.error(err);
    status(`Could not load the hand model: ${err.message}. Check your connection and switch <b>Pinch to click</b> on again.`);
    $("chkHand").checked = false;
  }
  handLoading = false;
}

// ---------- Per-frame loop ----------

function frame(t, fresh) {
  if (!fresh) return;
  const now = performance.now();
  clearOverlay();
  trackFace(detect("face", now), now);

  const handOn = $("chkHand").checked && !!models.hands;
  handEl.hidden = !handOn;
  if (handOn) trackHand(detect("hands", now), now);
}

function trackFace(res, now) {
  const lm = res?.faceLandmarks?.[0];
  if (!lm || lm.length < 478) {
    latest = null;
    setReading("position", "NO FACE", "bad", "Face the camera");
    setReading("eyes", "—");
    zctx.clearRect(0, 0, zoom.width, zoom.height);
    return;
  }

  const matrix = res.facialTransformationMatrixes?.[0]?.data ?? null;
  const blend = blendMap(res.faceBlendshapes?.[0]?.categories);
  latest = extractFeatures(lm, matrix, blend, video.videoWidth, video.videoHeight);
  const closed = latest.blink > Math.max(BLINK_MIN, blinkBase + BLINK_MARGIN);
  if (!closed) blinkBase += 0.02 * (latest.blink - blinkBase);
  setReading("eyes", closed ? "CLOSED" : "OPEN", closed ? "warn" : "");
  if (busy) closed ? closedFrames++ : openFrames++;

  if (closed && !wasClosed) setReading("blinks", String(++blinkCount));
  wasClosed = closed;

  if ($("chkMarks").checked && !busy) drawEyes(lm, closed);
  drawEyeZoom(lm, closed);
  showPosition(latest.head);
  if (closed) return;

  if (collector) collector.push(latest.features);
  recent.push({ t: now, f: latest.features });
  while (recent.length && now - recent[0].t > 600) recent.shift();

  if (model.trained) {
    const [rx, ry] = model.predict(latest.features);
    const [x, y] = smoother.update(clamp(rx, 0, innerWidth), clamp(ry, 0, innerHeight), now);
    gazeEl.style.transform = `translate(${x}px, ${y}px)`;
    if ($("chkHeatmap").checked && !busy && !showingResults) {
      paintHeat(x, y);
      if (!heatUsed) {
        heatUsed = true;
        $("btnClearMap").disabled = false;
      }
    }
  }
}

function trackHand(res, now) {
  const lm = res?.landmarks?.[0];
  if (!lm) {
    handEl.classList.add("lost");
    pinching = false;
    return;
  }
  handEl.classList.remove("lost");
  if ($("chkMarks").checked && !busy) drawHand(lm);

  const p = handPointer(lm);
  const [x, y] = handSmoother.update(p.x * innerWidth, p.y * innerHeight, now);
  handEl.style.transform = `translate(${x}px, ${y}px)`;
  handEl.classList.toggle("pinch", p.pinch);

  if (p.pinch && !pinching) {
    // Pinch = click the control under the hand pointer.
    document.elementFromPoint(x, y)?.closest(".chrome button, .chrome a, .chrome label")?.click();
    ripple(x, y);
  }
  pinching = p.pinch;
}

/** Tell the user if they've moved away from where they calibrated. */
function showPosition(head) {
  let value = "OK", label = "Position";
  if (head.scale < 0.035) [value, label] = ["TOO FAR", "Move closer"];
  else if (head.scale > 0.1) [value, label] = ["TOO CLOSE", "Move back"];
  else if (Math.abs(head.x - 0.5) > 0.2 || Math.abs(head.y - 0.5) > 0.25) [value, label] = ["OFF CENTRE", "Centre your face"];
  else if (calib.head && model.trained) {
    const moved =
      Math.abs(head.x - calib.head.x) > 0.06 ||
      Math.abs(head.y - calib.head.y) > 0.06 ||
      Math.abs(head.scale / calib.head.scale - 1) > 0.15;
    if (moved) [value, label] = ["MOVED", "Return or recalibrate"];
  }
  setReading("position", value, value === "OK" ? "ok" : "warn", label);
}

// ---------- Tracking marks ----------

/** A ring that reads on any background: dark underlay, then the colour. */
function ring(x, y, r, color) {
  for (const [w, c] of [[4, "rgba(0, 0, 0, 0.55)"], [2, color]]) {
    octx.lineWidth = w;
    octx.strokeStyle = c;
    octx.beginPath();
    octx.arc(x, y, r, 0, Math.PI * 2);
    octx.stroke();
  }
}

/** Iris rings and eye corners, drawn on the full-screen camera image. */
function drawEyes(lm, closed) {
  for (const eye of Object.values(EYES)) {
    for (const i of [eye.outer, eye.inner, eye.top, eye.bottom]) {
      const [x, y] = toScreen(lm[i].x, lm[i].y);
      octx.fillStyle = "rgba(0, 0, 0, 0.55)";
      octx.fillRect(x - 3, y - 3, 6, 6);
      octx.fillStyle = WHITE;
      octx.fillRect(x - 2, y - 2, 4, 4);
    }
    const [cx, cy] = toScreen(lm[eye.iris].x, lm[eye.iris].y);
    const [rx, ry] = toScreen(lm[eye.irisRing[0]].x, lm[eye.irisRing[0]].y);
    ring(cx, cy, Math.hypot(rx - cx, ry - cy), closed ? RED : WHITE);
  }
}

/** Close-up of both eyes, so you can check the rings sit on your irises. */
function drawEyeZoom(lm, closed) {
  const W = video.videoWidth, H = video.videoHeight;
  const half = zoom.width / 2, zh = zoom.height;
  // The right eye is on the left of the camera image; the canvas is mirrored like the camera.
  [EYES.right, EYES.left].forEach((eye, k) => {
    const a = lm[eye.outer], b = lm[eye.inner];
    const cx = ((a.x + b.x) / 2) * W, cy = ((a.y + b.y) / 2) * H;
    const sw = Math.hypot((a.x - b.x) * W, (a.y - b.y) * H) * 1.8;
    const sh = (sw * zh) / half;
    const sx = cx - sw / 2, sy = cy - sh / 2, dx = k * half;
    zctx.drawImage(video, sx, sy, sw, sh, dx, 0, half, zh);

    const map = (p) => [dx + ((p.x * W - sx) / sw) * half, ((p.y * H - sy) / sh) * zh];
    const [ix, iy] = map(lm[eye.iris]);
    const [rx, ry] = map(lm[eye.irisRing[0]]);
    zctx.strokeStyle = closed ? RED : WHITE;
    zctx.lineWidth = 3;
    zctx.beginPath();
    zctx.arc(ix, iy, Math.hypot(rx - ix, ry - iy), 0, Math.PI * 2);
    zctx.stroke();
    zctx.fillStyle = zctx.strokeStyle;
    zctx.fillRect(ix - 3, iy - 3, 6, 6);
  });
  zctx.fillStyle = INK;
  zctx.fillRect(half - 1, 0, 2, zh); // divider
}

function drawHand(lm) {
  for (const [w, c] of [[5, "rgba(0, 0, 0, 0.45)"], [2, WHITE]]) {
    octx.lineWidth = w;
    octx.strokeStyle = c;
    octx.beginPath();
    for (const [a, b] of HAND_BONES) {
      octx.moveTo(...toScreen(lm[a].x, lm[a].y));
      octx.lineTo(...toScreen(lm[b].x, lm[b].y));
    }
    octx.stroke();
  }
}

function paintHeat(x, y) {
  const g = hctx.createRadialGradient(x, y, 0, x, y, 44);
  g.addColorStop(0, "rgba(232, 48, 60, 0.1)");
  g.addColorStop(1, "rgba(232, 48, 60, 0)");
  hctx.fillStyle = g;
  hctx.fillRect(x - 44, y - 44, 88, 88);
}

function ripple(x, y) {
  const d = document.createElement("div");
  d.className = "ripple";
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  document.body.append(d);
  setTimeout(() => d.remove(), 600);
}

// ---------- Calibration ----------

/** Points as fractions of the screen, turned into pixels. */
const toPx = (pts) => pts.map(([fx, fy]) => [fx * innerWidth, fy * innerHeight]);

// 3x3 grid + 4 in-between points = 13 targets, covering edges and middle.
const CALIB_POINTS = [
  [0.06, 0.08], [0.5, 0.08], [0.94, 0.08],
  [0.06, 0.5], [0.5, 0.5], [0.94, 0.5],
  [0.06, 0.92], [0.5, 0.92], [0.94, 0.92],
  [0.28, 0.29], [0.72, 0.29], [0.28, 0.71], [0.72, 0.71],
];
// The lower pair sits at 0.75 so its result rings clear the folded dock in a short window.
const TEST_POINTS = [[0.2, 0.2], [0.8, 0.2], [0.5, 0.4], [0.2, 0.75], [0.8, 0.75], [0.5, 0.65]];

/**
 * Show the target at each point and collect feature samples there.
 * Returns null if the run was cancelled (Esc, or leaving the instrument).
 */
async function runTargets(points) {
  const out = [];
  busy = true;
  cancelled = false;
  showingResults = false;
  gazeEl.hidden = true;
  lights();
  targetEl.hidden = false;
  for (const [i, [x, y]] of points.entries()) {
    testNote(`Point ${i + 1} of ${points.length}.`, "Head still, eyes on the dot. Esc cancels.");
    targetEl.classList.remove("collecting");
    targetEl.style.left = `${x}px`;
    targetEl.style.top = `${y}px`;
    await sleep(SETTLE_MS);
    if (cancelled) break;
    targetEl.classList.add("collecting");
    collector = [];
    await sleep(SAMPLE_MS);
    if (cancelled) break;
    out.push({ x, y, samples: cleanSamples(collector) });
    collector = null;
  }
  collector = null;
  targetEl.hidden = true;
  targetEl.classList.remove("collecting");
  busy = false;
  gazeEl.hidden = !active || !model.trained;
  lights();
  toggleButtons(true);
  return cancelled ? null : out;
}

async function calibrate() {
  if (busy) return;
  if (!latest) return status("No face found. Face the camera, then press <b>Calibrate</b> again.");
  toggleButtons(false);
  clearMap();
  status("Calibrating: follow the target with your eyes and keep your head still. <b>Esc</b> cancels.");

  closedFrames = openFrames = 0;
  const pts = toPx(CALIB_POINTS).sort(() => Math.random() - 0.5);
  const heads = [];
  const sampler = setInterval(() => latest && heads.push(latest.head), 200);
  const results = await runTargets(pts);
  clearInterval(sampler);
  if (!results) return status("Calibration cancelled. Press <b>Calibrate</b> to start again.");

  const X = [], Y = [], groups = [];
  results.forEach((r, g) => {
    for (const f of r.samples) {
      X.push(f);
      Y.push([r.x, r.y]);
      groups.push(g);
    }
  });
  const missing = results.filter((r) => r.samples.length < 5).length;
  if (closedFrames > openFrames)
    return status("Calibration failed: your eyes read as closed most of the time. Raise the camera or screen so you look straight at it, then calibrate again.");
  if (X.length < 100 || missing > 2 || !heads.length)
    return status("Calibration failed: too few samples. Check the rings sit on your irises and the room is bright enough, then calibrate again.");

  Object.assign(calib, { X, Y, groups, clickIds: [] });
  const avg = (k) => heads.reduce((s, h) => s + h[k], 0) / heads.length;
  calib.head = { x: avg("x"), y: avg("y"), scale: avg("scale") };

  const cv = model.fit(calib.X, calib.Y, calib.groups);
  smoother.reset();
  gazeEl.hidden = !active;
  toggleButtons(true);
  setReading("eyeError", `${Math.round(cv)} PX`, "", "Gaze error, estimated");
  status("Calibrated. Press <b>Test accuracy</b> to measure it. Clicking while you look at the mouse pointer also teaches it.");
}

async function validate() {
  if (busy || !model.trained) return;
  toggleButtons(false);
  clearMap();
  status("Testing: look at each target. <b>Esc</b> cancels.");
  const results = await runTargets(toPx(TEST_POINTS).sort(() => Math.random() - 0.5));
  if (!results) return status("Test cancelled.");

  const errs = [];
  for (const r of results) {
    if (!r.samples.length) continue;
    const preds = r.samples.map((f) => model.predict(f));
    for (const [px, py] of preds) errs.push(Math.hypot(px - r.x, py - r.y));
    const mx = preds.reduce((s, p) => s + p[0], 0) / preds.length;
    const my = preds.reduce((s, p) => s + p[1], 0) / preds.length;
    drawTestResult(r.x, r.y, mx, my, preds);
  }
  if (!errs.length) return status("The test collected no samples. Face the camera and press <b>Test accuracy</b> again.");
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const pct = (100 * mean) / Math.hypot(innerWidth, innerHeight);
  showingResults = true;
  heatUsed = true; // the results are drawn on the same canvas
  // The results use the whole screen, so the dock folds down to the number.
  dockWasFolded = dockFolded();
  foldDock(true);
  lights();
  setReading("eyeError", `${Math.round(mean)} PX`, "", `Gaze error, ${pct.toFixed(1)}% of screen`);
  testNote("White rings: where you looked.", "Red: where your gaze was read.");
  status(`Average error ${Math.round(mean)} px, ${pct.toFixed(1)}% of the screen. Press <b>Test accuracy</b> to measure again.`);
}

/** Draw target, each prediction, and the average prediction for one test point. */
function drawTestResult(tx, ty, mx, my, preds) {
  hctx.fillStyle = "rgba(232, 48, 60, 0.35)";
  for (const [px, py] of preds) hctx.fillRect(px - 2, py - 2, 4, 4);
  hctx.strokeStyle = RED;
  hctx.lineWidth = 2;
  hctx.beginPath();
  hctx.moveTo(tx, ty);
  hctx.lineTo(mx, my);
  hctx.stroke();
  hctx.strokeStyle = WHITE;
  hctx.lineWidth = 3;
  hctx.beginPath();
  hctx.arc(tx, ty, 11, 0, Math.PI * 2);
  hctx.stroke();
  hctx.fillStyle = RED;
  hctx.beginPath();
  hctx.arc(mx, my, 6, 0, Math.PI * 2);
  hctx.fill();
}

/** Clicking while looking at the mouse pointer = one more calibration point. */
function learnFromClick(e) {
  if (!active || !model.trained || busy || !$("chkLearn").checked || e.pointerType !== "mouse") return;
  if (e.target.closest(".chrome, #testNote")) return;
  const now = performance.now();
  const feats = recent.filter((r) => now - r.t < 400).map((r) => r.f);
  if (feats.length < 3) return;

  const id = `click${clickN++}`;
  for (const f of feats) {
    calib.X.push(f);
    calib.Y.push([e.clientX, e.clientY]);
    calib.groups.push(id);
  }
  calib.clickIds.push(id);
  if (calib.clickIds.length > MAX_CLICK_POINTS) {
    const old = calib.clickIds.shift();
    const keep = calib.groups.map((g) => g !== old);
    calib.X = calib.X.filter((_, i) => keep[i]);
    calib.Y = calib.Y.filter((_, i) => keep[i]);
    calib.groups = calib.groups.filter((_, i) => keep[i]);
  }
  model.fit(calib.X, calib.Y, calib.groups, { crossValidate: false });
  ripple(e.clientX, e.clientY);
}

function toggleButtons(on) {
  $("btnCalibrate").disabled = !on;
  $("btnValidate").disabled = !on || !model.trained;
}

/** Wipe the heatmap and any test results, and bring the camera back up. */
function clearMap() {
  hctx.clearRect(0, 0, innerWidth, innerHeight);
  if (showingResults) foldDock(dockWasFolded);
  showingResults = heatUsed = false;
  lights();
}

// ---------- UI wiring ----------

$("btnCalibrate").onclick = calibrate;
$("btnValidate").onclick = validate;
$("btnClearMap").onclick = $("btnBack").onclick = clearMap;
$("rngSmooth").oninput = (e) => (smoother.strength = +e.target.value);
$("chkMarks").onchange = clearOverlay;
$("chkHeatmap").onchange = (e) => {
  if (e.target.checked && !model.trained) status("The heatmap starts drawing once you have calibrated.");
  lights();
};
$("chkHand").onchange = (e) => e.target.checked && active && loadHands();
addEventListener("pointerdown", learnFromClick);

export default {
  id: "eye",
  title: "Eye tracking",
  intro: "Follows where you look on the screen. Turn on the camera, then calibrate.",
  enter,
  leave,
  frame,
  /** Keyboard shortcuts while this instrument is open. */
  key(k) {
    if (k === "c" && !$("btnCalibrate").disabled) calibrate();
    else if (k === "t" && !$("btnValidate").disabled) validate();
    else return false;
    return true;
  },
  /** Esc: stop a run, or put the test results away. */
  cancel() {
    if (busy) cancelled = true;
    else if (showingResults) clearMap();
    else return false;
    return true;
  },
};
