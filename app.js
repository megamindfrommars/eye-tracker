import { FaceLandmarker, HandLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { EYES, blendMap, extractFeatures, cleanSamples, GazeModel, GazeSmoother } from "./gaze-model.js?v=7";
import { HAND_BONES, handPointer } from "./hand.js?v=7";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const FACE_MODEL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";
const HAND_MODEL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// A blink is a blink score well above your normal resting score.
// Resting scores differ per face (and rise when looking down), so it adapts.
const BLINK_MIN = 0.5, BLINK_MARGIN = 0.3;
const SETTLE_MS = 800; // time to let the eyes land on a target before sampling
const SAMPLE_MS = 1200; // how long to sample each target
const MAX_CLICK_POINTS = 40; // how many click-calibration points to remember

const $ = (id) => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), octx = overlay.getContext("2d");
const heat = $("heatmap"), hctx = heat.getContext("2d");
const zoom = $("eyeZoom"), zctx = zoom.getContext("2d");
const gazeEl = $("gaze"), targetEl = $("target"), handEl = $("hand");

let fileset = null, faceLm = null, handLm = null, handLoading = false;
let lastVideoTime = -1;
let latest = null; // most recent face result or null when no face
let recent = []; // last ~0.6 s of open-eye features, for click learning
let collector = null; // array that calibration pushes samples into
let busy = false; // calibrating or testing
let blinkCount = 0, wasClosed = false, blinkBase = 0.2;
let closedFrames = 0, openFrames = 0; // counted during calibration
let frames = 0, fpsT = performance.now();

// Training data, kept so click-calibration can add to it.
const calib = { X: [], Y: [], groups: [], clickIds: [], head: null };
let clickN = 0;

const model = new GazeModel();
const smoother = new GazeSmoother(+$("rngSmooth").value);
const handSmoother = new GazeSmoother(0.6);
let pinching = false;

const setStatus = (html) => ($("status").innerHTML = html);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- Setup ----------

function resizeHeatmap() {
  const dpr = devicePixelRatio || 1;
  heat.width = innerWidth * dpr;
  heat.height = innerHeight * dpr;
  hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
addEventListener("resize", resizeHeatmap);
resizeHeatmap();

async function start() {
  $("btnStart").disabled = true;
  try {
    setStatus("Loading face model…");
    fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    faceLm = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });

    setStatus("Asking for camera access…");
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
      audio: false,
    });
    await video.play();
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;
    // Match the preview box to the camera's shape so the drawing lines up with the video.
    document.querySelector(".preview").style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;

    $("btnCalibrate").disabled = false;
    $("chkHand").disabled = false;
    setStatus("Camera on. Sit about an arm's length away, then click <b>Calibrate</b>.");
    if ($("chkHand").checked) loadHands();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    $("btnStart").disabled = false;
    setStatus(`Could not start: ${err.message}`);
  }
}

async function loadHands() {
  if (handLm || handLoading || !fileset) return;
  handLoading = true;
  try {
    handLm = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: HAND_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 1,
    });
  } catch (err) {
    console.error(err);
    setStatus(`Could not load hand model: ${err.message}`);
    $("chkHand").checked = false;
  }
  handLoading = false;
}

// ---------- Per-frame loop ----------

function loop() {
  requestAnimationFrame(loop);
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();

  octx.clearRect(0, 0, overlay.width, overlay.height);
  countFps(now);
  trackFace(faceLm.detectForVideo(video, now), now);

  const handOn = $("chkHand").checked && handLm;
  handEl.hidden = !handOn;
  if (handOn) trackHand(handLm.detectForVideo(video, now), now);
}

function trackFace(res, now) {
  const lm = res.faceLandmarks?.[0];
  if (!lm || lm.length < 478) {
    latest = null;
    $("position").textContent = "No face";
    zctx.clearRect(0, 0, zoom.width, zoom.height);
    return;
  }

  const matrix = res.facialTransformationMatrixes?.[0]?.data ?? null;
  const blend = blendMap(res.faceBlendshapes?.[0]?.categories);
  latest = extractFeatures(lm, matrix, blend, video.videoWidth, video.videoHeight);
  const closed = latest.blink > Math.max(BLINK_MIN, blinkBase + BLINK_MARGIN);
  if (!closed) blinkBase += 0.02 * (latest.blink - blinkBase);
  $("eyes").textContent = `${closed ? "closed" : "open"} (${latest.blink.toFixed(2)})`;
  if (busy) closed ? closedFrames++ : openFrames++;

  if (closed && !wasClosed) $("blinks").textContent = ++blinkCount;
  wasClosed = closed;

  drawEyes(lm, closed);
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
    if ($("chkHeatmap").checked && !busy) paintHeat(x, y);
  }
}

function trackHand(res, now) {
  const lm = res.landmarks?.[0];
  if (!lm) {
    handEl.classList.add("lost");
    pinching = false;
    return;
  }
  handEl.classList.remove("lost");
  drawHand(lm);

  const p = handPointer(lm);
  const [x, y] = handSmoother.update(p.x * innerWidth, p.y * innerHeight, now);
  handEl.style.transform = `translate(${x}px, ${y}px)`;
  handEl.classList.toggle("pinch", p.pinch);

  if (p.pinch && !pinching) {
    // Pinch = click whatever is under the hand cursor.
    const el = document.elementFromPoint(x, y);
    if (el && el !== document.body && el !== heat) el.click();
    ripple(x, y, "#4fc3ff");
  }
  pinching = p.pinch;
}

/** Tell the user if they've moved away from where they calibrated. */
function showPosition(head) {
  let msg = "OK";
  if (head.scale < 0.035) msg = "Too far: move closer";
  else if (head.scale > 0.1) msg = "Too close: move back";
  else if (Math.abs(head.x - 0.5) > 0.2 || Math.abs(head.y - 0.5) > 0.25) msg = "Centre your face";
  if (calib.head && model.trained && msg === "OK") {
    const moved =
      Math.abs(head.x - calib.head.x) > 0.06 ||
      Math.abs(head.y - calib.head.y) > 0.06 ||
      Math.abs(head.scale / calib.head.scale - 1) > 0.15;
    if (moved) msg = "You moved: return to your calibration position or re-calibrate";
  }
  const el = $("position");
  el.textContent = msg;
  el.className = msg === "OK" ? "ok" : "warn";
}

function countFps(now) {
  frames++;
  if (now - fpsT > 1000) {
    $("fps").textContent = Math.round((frames * 1000) / (now - fpsT));
    frames = 0;
    fpsT = now;
  }
}

function drawEyes(lm, closed) {
  const W = overlay.width, H = overlay.height;
  for (const eye of Object.values(EYES)) {
    octx.fillStyle = "rgba(120, 200, 255, 0.9)";
    for (const i of [eye.outer, eye.inner, eye.top, eye.bottom]) {
      octx.beginPath();
      octx.arc(lm[i].x * W, lm[i].y * H, 3, 0, Math.PI * 2);
      octx.fill();
    }
    const c = lm[eye.iris], ring = lm[eye.irisRing[0]];
    const r = Math.hypot((ring.x - c.x) * W, (ring.y - c.y) * H);
    octx.strokeStyle = closed ? "#ff5050" : "#4fff9a";
    octx.lineWidth = 2;
    octx.beginPath();
    octx.arc(c.x * W, c.y * H, r, 0, Math.PI * 2);
    octx.stroke();
  }
}

/** Close-up of both eyes, so you can check the circles sit on your irises. */
function drawEyeZoom(lm, closed) {
  const W = video.videoWidth, H = video.videoHeight;
  const half = zoom.width / 2, zh = zoom.height;
  // The right eye is on the left of the camera image; the canvas is mirrored like the preview.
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
    zctx.strokeStyle = closed ? "#ff5050" : "#4fff9a";
    zctx.lineWidth = 2;
    zctx.beginPath();
    zctx.arc(ix, iy, Math.hypot(rx - ix, ry - iy), 0, Math.PI * 2);
    zctx.stroke();
    zctx.fillStyle = zctx.strokeStyle;
    zctx.fillRect(ix - 2, iy - 2, 4, 4);
  });
  zctx.fillStyle = "#101114";
  zctx.fillRect(half - 1, 0, 2, zh); // divider
}

function drawHand(lm) {
  const W = overlay.width, H = overlay.height;
  octx.strokeStyle = "#4fc3ff";
  octx.lineWidth = 3;
  for (const [a, b] of HAND_BONES) {
    octx.beginPath();
    octx.moveTo(lm[a].x * W, lm[a].y * H);
    octx.lineTo(lm[b].x * W, lm[b].y * H);
    octx.stroke();
  }
}

function paintHeat(x, y) {
  const g = hctx.createRadialGradient(x, y, 0, x, y, 40);
  g.addColorStop(0, "rgba(255, 120, 40, 0.08)");
  g.addColorStop(1, "rgba(255, 120, 40, 0)");
  hctx.fillStyle = g;
  hctx.fillRect(x - 40, y - 40, 80, 80);
}

function ripple(x, y, color) {
  const d = document.createElement("div");
  d.className = "ripple";
  d.style.left = `${x}px`;
  d.style.top = `${y}px`;
  d.style.borderColor = color;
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
const TEST_POINTS = [[0.2, 0.2], [0.8, 0.2], [0.5, 0.4], [0.2, 0.8], [0.8, 0.8], [0.5, 0.65]];

/** Show the target at each point and collect feature samples there. */
async function runTargets(points) {
  const out = [];
  busy = true;
  document.body.classList.add("calibrating");
  targetEl.hidden = false;
  for (const [x, y] of points) {
    targetEl.classList.remove("collecting");
    targetEl.style.left = `${x}px`;
    targetEl.style.top = `${y}px`;
    await sleep(SETTLE_MS);
    targetEl.classList.add("collecting");
    collector = [];
    await sleep(SAMPLE_MS);
    out.push({ x, y, samples: cleanSamples(collector) });
    collector = null;
  }
  targetEl.hidden = true;
  document.body.classList.remove("calibrating");
  busy = false;
  return out;
}

async function calibrate() {
  if (!latest) return setStatus("No face found. Face the camera and try again.");
  toggleButtons(false);
  gazeEl.hidden = true;
  setStatus("Calibrating… follow the dot with your eyes, keep your head still.");

  closedFrames = openFrames = 0;
  const pts = toPx(CALIB_POINTS).sort(() => Math.random() - 0.5);
  const heads = [];
  const sampler = setInterval(() => latest && heads.push(latest.head), 200);
  const results = await runTargets(pts);
  clearInterval(sampler);

  calib.X = []; calib.Y = []; calib.groups = []; calib.clickIds = [];
  results.forEach((r, g) => {
    for (const f of r.samples) {
      calib.X.push(f);
      calib.Y.push([r.x, r.y]);
      calib.groups.push(g);
    }
  });
  toggleButtons(true);
  const missing = results.filter((r) => r.samples.length < 5).length;
  if (closedFrames > openFrames)
    return setStatus("Calibration failed: your eyes were read as closed most of the time. Raise the camera or your screen so you look more straight at it, and try again.");
  if (calib.X.length < 100 || missing > 2)
    return setStatus("Too few samples (out of frame, or too dark?). Check the green circles are on your eyes and try again.");

  const avg = (k) => heads.reduce((s, h) => s + h[k], 0) / heads.length;
  calib.head = { x: avg("x"), y: avg("y"), scale: avg("scale") };

  const cv = model.fit(calib.X, calib.Y, calib.groups);
  smoother.reset();
  gazeEl.hidden = false;
  $("btnValidate").disabled = false;
  $("error").textContent = `~${Math.round(cv)} px (estimate)`;
  setStatus("Calibrated! Click <b>Test accuracy</b> to measure it. Clicking anywhere while looking at the mouse also teaches it.");
}

async function validate() {
  toggleButtons(false);
  hctx.clearRect(0, 0, innerWidth, innerHeight);
  setStatus("Testing… look at each dot.");
  const results = await runTargets(toPx(TEST_POINTS).sort(() => Math.random() - 0.5));
  toggleButtons(true);

  const errs = [];
  for (const r of results) {
    if (!r.samples.length) continue;
    const preds = r.samples.map((f) => model.predict(f));
    for (const [px, py] of preds) errs.push(Math.hypot(px - r.x, py - r.y));
    const mx = preds.reduce((s, p) => s + p[0], 0) / preds.length;
    const my = preds.reduce((s, p) => s + p[1], 0) / preds.length;
    drawTestResult(r.x, r.y, mx, my, preds);
  }
  if (!errs.length) return setStatus("No samples collected. Try again.");
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const pct = (100 * mean) / Math.hypot(innerWidth, innerHeight);
  $("error").textContent = `${Math.round(mean)} px (${pct.toFixed(1)}% of screen)`;
  setStatus(
    `Average error ${Math.round(mean)} px. On screen: yellow = where you looked, red = where it thought. ` +
      `Small red clouds far from yellow = offset; big clouds = jitter.`
  );
}

/** Draw target, each prediction, and the average prediction for one test point. */
function drawTestResult(tx, ty, mx, my, preds) {
  hctx.fillStyle = "rgba(255, 80, 80, 0.25)";
  for (const [px, py] of preds) hctx.fillRect(px - 2, py - 2, 4, 4);
  hctx.strokeStyle = "#ff5050";
  hctx.lineWidth = 2;
  hctx.beginPath();
  hctx.moveTo(tx, ty);
  hctx.lineTo(mx, my);
  hctx.stroke();
  hctx.fillStyle = "#ffd84f";
  hctx.beginPath();
  hctx.arc(tx, ty, 9, 0, Math.PI * 2);
  hctx.fill();
  hctx.fillStyle = "#ff5050";
  hctx.beginPath();
  hctx.arc(mx, my, 6, 0, Math.PI * 2);
  hctx.fill();
}

/** Clicking while looking at the mouse pointer = one more calibration point. */
function learnFromClick(e) {
  if (!model.trained || busy || !$("chkLearn").checked || e.pointerType !== "mouse") return;
  if (e.target.closest("#panel")) return;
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
  ripple(e.clientX, e.clientY, "#ffd84f");
}

function toggleButtons(on) {
  $("btnCalibrate").disabled = !on;
  $("btnValidate").disabled = !on || !model.trained;
}

// ---------- UI wiring ----------

$("btnStart").onclick = start;
$("btnCalibrate").onclick = calibrate;
$("btnValidate").onclick = validate;
$("btnClearHeat").onclick = () => hctx.clearRect(0, 0, innerWidth, innerHeight);
$("rngSmooth").oninput = (e) => (smoother.strength = +e.target.value);
$("chkPreview").onchange = (e) => document.querySelector(".preview").classList.toggle("hidden", !e.target.checked);
$("chkHeatmap").onchange = (e) => {
  if (e.target.checked && !model.trained) setStatus("The heatmap starts drawing after you <b>Calibrate</b>.");
};
$("chkHand").onchange = (e) => e.target.checked && loadHands();
addEventListener("pointerdown", learnFromClick);
