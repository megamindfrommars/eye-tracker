import { FaceLandmarker, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { EYES, extractFeatures, GazeModel, GazeSmoother } from "./gaze-model.js";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

const BLINK_EAR = 0.18; // eye aspect ratio below this = eyes closed
const SETTLE_MS = 700; // time to let the eyes land on a target before sampling
const SAMPLE_MS = 1000; // how long to sample each target

const $ = (id) => document.getElementById(id);
const video = $("video"), overlay = $("overlay"), octx = overlay.getContext("2d");
const heat = $("heatmap"), hctx = heat.getContext("2d");
const gazeEl = $("gaze"), targetEl = $("target");

let landmarker = null;
let lastVideoTime = -1;
let latest = null; // most recent { features, ear } or null when no face
let collector = null; // array that calibration pushes samples into
let blinkCount = 0, wasClosed = false;
let frames = 0, fpsT = performance.now();

const model = new GazeModel();
const smoother = new GazeSmoother(+$("rngSmooth").value);

const setStatus = (html) => ($("status").innerHTML = html);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    landmarker = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL_URL, delegate: "GPU" },
      runningMode: "VIDEO",
      numFaces: 1,
      outputFacialTransformationMatrixes: true,
    });

    setStatus("Asking for camera access…");
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: 1280, height: 720, facingMode: "user" },
      audio: false,
    });
    await video.play();
    overlay.width = video.videoWidth;
    overlay.height = video.videoHeight;

    $("btnCalibrate").disabled = false;
    setStatus("Camera on. Click <b>Calibrate</b> and follow the yellow dot with your eyes.");
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    $("btnStart").disabled = false;
    setStatus(`Could not start: ${err.message}. Serve over http://localhost or https.`);
  }
}

// ---------- Per-frame loop ----------

function loop() {
  requestAnimationFrame(loop);
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;

  const res = landmarker.detectForVideo(video, performance.now());
  const lm = res.faceLandmarks?.[0];
  octx.clearRect(0, 0, overlay.width, overlay.height);

  countFps();
  if (!lm || lm.length < 478) {
    latest = null;
    return;
  }

  const matrix = res.facialTransformationMatrixes?.[0]?.data ?? null;
  latest = extractFeatures(lm, matrix, video.videoWidth, video.videoHeight);
  const closed = latest.ear < BLINK_EAR;

  if (closed && !wasClosed) $("blinks").textContent = ++blinkCount;
  wasClosed = closed;

  drawEyes(lm, closed);
  if (collector && !closed) collector.push(latest.features);

  if (model.trained) {
    gazeEl.classList.toggle("blink", closed);
    if (closed) return; // keep the last position while blinking
    const [rx, ry] = model.predict(latest.features);
    const [x, y] = smoother.update(clamp(rx, 0, innerWidth), clamp(ry, 0, innerHeight));
    gazeEl.style.transform = `translate(${x}px, ${y}px)`;
    if ($("chkHeatmap").checked) paintHeat(x, y);
  }
}

function countFps() {
  frames++;
  const now = performance.now();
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
    // iris radius from its ring of landmarks
    const c = lm[eye.iris], ring = lm[eye.irisRing[0]];
    const r = Math.hypot((ring.x - c.x) * W, (ring.y - c.y) * H);
    octx.strokeStyle = closed ? "#ff5050" : "#4fff9a";
    octx.lineWidth = 2;
    octx.beginPath();
    octx.arc(c.x * W, c.y * H, r, 0, Math.PI * 2);
    octx.stroke();
  }
}

function paintHeat(x, y) {
  const g = hctx.createRadialGradient(x, y, 0, x, y, 40);
  g.addColorStop(0, "rgba(255, 120, 40, 0.06)");
  g.addColorStop(1, "rgba(255, 120, 40, 0)");
  hctx.fillStyle = g;
  hctx.fillRect(x - 40, y - 40, 80, 80);
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ---------- Calibration ----------

function gridPoints(cols, rows, margin = 0.08) {
  const pts = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const fx = margin + (c / (cols - 1)) * (1 - 2 * margin);
      const fy = margin + (r / (rows - 1)) * (1 - 2 * margin);
      pts.push([fx * innerWidth, fy * innerHeight]);
    }
  return pts;
}

/** Show the target at each point and collect feature samples there. */
async function runTargets(points) {
  const out = [];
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
    out.push({ x, y, samples: collector });
    collector = null;
  }
  targetEl.hidden = true;
  document.body.classList.remove("calibrating");
  return out;
}

async function calibrate() {
  if (!latest) return setStatus("No face found. Face the camera and try again.");
  toggleButtons(false);
  gazeEl.hidden = true;
  setStatus("Calibrating… follow the dot.");

  // 3x3 grid in a shuffled order, plus the centre again.
  const pts = gridPoints(3, 3).sort(() => Math.random() - 0.5);
  pts.push([innerWidth / 2, innerHeight / 2]);
  const results = await runTargets(pts);

  const X = [], Y = [];
  for (const r of results) for (const f of r.samples) {
    X.push(f);
    Y.push([r.x, r.y]);
  }
  toggleButtons(true);
  if (X.length < 60) return setStatus("Too few samples (were you blinking or out of frame?). Try again.");

  const err = model.fit(X, Y);
  smoother.reset();
  gazeEl.hidden = false;
  $("btnValidate").disabled = false;
  $("error").textContent = `${Math.round(err)} px (fit)`;
  setStatus("Calibrated! The red dot should follow your gaze. Click <b>Test accuracy</b> to measure it.");
}

async function validate() {
  toggleButtons(false);
  setStatus("Testing… look at each dot.");
  const pts = gridPoints(3, 2, 0.2).sort(() => Math.random() - 0.5);
  const results = await runTargets(pts);
  toggleButtons(true);

  const errs = [];
  for (const r of results) for (const f of r.samples) {
    const [px, py] = model.predict(f);
    errs.push(Math.hypot(px - r.x, py - r.y));
  }
  if (!errs.length) return setStatus("No samples collected. Try again.");
  const mean = errs.reduce((a, b) => a + b, 0) / errs.length;
  const pct = (100 * mean) / Math.hypot(innerWidth, innerHeight);
  $("error").textContent = `${Math.round(mean)} px (${pct.toFixed(1)}% of screen)`;
  setStatus(`Average error is ${Math.round(mean)} px. Under ~150 px is good for a webcam.`);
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
