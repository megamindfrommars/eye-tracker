// Shared by every instrument: the camera, the MediaPipe models, the overlay
// canvas, the readings and the status line. The camera starts once and stays
// on when you switch instruments; each model loads the first time one needs it.

import { FaceLandmarker, HandLandmarker, ImageSegmenter, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODELS = "https://storage.googleapis.com/mediapipe-models";

const SOURCES = {
  face: [FaceLandmarker, `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`,
    { numFaces: 1, outputFaceBlendshapes: true, outputFacialTransformationMatrixes: true }],
  hands: [HandLandmarker, `${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`,
    { numHands: 2 }],
  segmenter: [ImageSegmenter, `${MODELS}/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`,
    { outputCategoryMask: true, outputConfidenceMasks: false }],
};
/** How each model is named in messages. */
export const MODEL_NAMES = { face: "face", hands: "hand", segmenter: "segmentation" };

export const $ = (id) => document.getElementById(id);
export const video = $("video");
export const cam = { on: false, w: 1280, h: 720, aspect: 16 / 9 };

// ---------- Models ----------

let fileset = null;
const loading = {};
/** Loaded models by name: face, hands, segmenter. */
export const models = {};

/** Load a model once; later calls get the same promise. */
export function loadModel(name) {
  loading[name] ??= (async () => {
    fileset ??= FilesetResolver.forVisionTasks(WASM_URL);
    const [Task, path, options] = SOURCES[name];
    models[name] = await Task.createFromOptions(await fileset, {
      baseOptions: { modelAssetPath: path, delegate: "GPU" },
      runningMode: "VIDEO",
      ...options,
    });
    return models[name];
  })().catch((err) => {
    delete loading[name]; // let the next attempt try again
    throw err;
  });
  return loading[name];
}

// Results are kept per camera frame, so two callers in one frame share one run.
let frameNo = 0;
const cache = {};
export const nextFrame = () => frameNo++;

/** Run the face or hand model on the current camera frame (null if it isn't loaded). */
export function detect(name, now) {
  const m = models[name];
  if (!m) return null;
  if (cache[name]?.frame !== frameNo) cache[name] = { frame: frameNo, result: m.detectForVideo(video, now) };
  return cache[name].result;
}

// ---------- Camera ----------

export async function startCamera() {
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: "user" },
    audio: false,
  });
  await video.play();
  cam.w = video.videoWidth;
  cam.h = video.videoHeight;
  cam.aspect = cam.w / cam.h;
  cam.on = true;
}

// The camera fills the window, cropped at the edges (like object-fit: cover)
// and mirrored like a selfie. These convert between camera coordinates
// (0..1, as the camera sees it) and window pixels.
const coverScale = () => Math.max(innerWidth / cam.w, innerHeight / cam.h);
export function toScreen(x, y) {
  const s = coverScale();
  return [innerWidth / 2 - (x - 0.5) * cam.w * s, innerHeight / 2 + (y - 0.5) * cam.h * s];
}
export function toCamera(sx, sy) {
  const s = coverScale();
  return { x: 0.5 - (sx - innerWidth / 2) / (cam.w * s), y: 0.5 + (sy - innerHeight / 2) / (cam.h * s) };
}

// ---------- Overlay: tracking marks drawn over the camera, in window pixels ----------

export const overlay = $("overlay");
export const octx = overlay.getContext("2d");
export function sizeCanvas(c, ctx) {
  const dpr = devicePixelRatio || 1;
  c.width = Math.round(innerWidth * dpr);
  c.height = Math.round(innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
export const clearOverlay = () => octx.clearRect(0, 0, innerWidth, innerHeight);
sizeCanvas(overlay, octx);
addEventListener("resize", () => sizeCanvas(overlay, octx));

// ---------- The dock and the note under a test ----------

/** Fold the dock down to its main reading, or open it again. */
export function foldDock(folded) {
  $("dock").classList.toggle("collapsed", folded);
  const b = $("btnCollapse");
  b.setAttribute("aria-expanded", !folded);
  b.title = folded ? "Open panel" : "Fold panel away";
  b.setAttribute("aria-label", b.title);
  refit($("dock"));
}
export const dockFolded = () => $("dock").classList.contains("collapsed");

/**
 * A line of help while the panels are away for a test. It wraps between its
 * sentences; during a test a small window shows only the first one.
 */
export function testNote(...sentences) {
  $("noteText").replaceChildren(
    ...sentences.flatMap((s) => [Object.assign(document.createElement("span"), { textContent: s }), " "])
  );
}

// ---------- Status line and readings ----------

const statuses = {};
let shownStatus = null;
/** Set an instrument's status message; it shows while that instrument is open. */
export function say(mode, html) {
  statuses[mode] = html;
  if (mode === shownStatus) $("status").innerHTML = html;
}
export function showStatusOf(mode) {
  shownStatus = mode;
  $("status").innerHTML = statuses[mode] ?? "";
}

/**
 * Update one line of a reading ladder. `state` colours it (ok, warn, bad);
 * `label` replaces the small label beside it. Long values shrink to fit.
 */
export function setReading(id, text, state = "", label) {
  const el = $(id);
  if (el.textContent !== text) {
    el.textContent = text;
    fit(el);
  }
  if ((el.dataset.state ?? "") !== state) el.dataset.state = state;
  if (label !== undefined && el.previousElementSibling.textContent !== label) el.previousElementSibling.textContent = label;
}
function fit(el) {
  el.style.fontSize = "";
  if (el.clientWidth && el.scrollWidth > el.clientWidth)
    el.style.fontSize = `${(parseFloat(getComputedStyle(el).fontSize) * el.clientWidth) / el.scrollWidth}px`;
}
/** Re-fit every reading inside el (after it becomes visible). */
export const refit = (el) => el.querySelectorAll(".ladder dd").forEach(fit);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
