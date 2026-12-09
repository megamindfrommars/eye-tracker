// Body Parts: colour each part of you live (nose, cheeks, ears, hair, neck, hands…).

import { FaceLandmarker, HandLandmarker, ImageSegmenter, FilesetResolver } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";
import { HAND_BONES } from "./hand.js?v=8";
import { PART, PART_INFO, faceFrame, labelImage } from "./parts.js?v=8";

const WASM_URL = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm";
const MODELS = "https://storage.googleapis.com/mediapipe-models";
const FACE_MODEL = `${MODELS}/face_landmarker/face_landmarker/float16/1/face_landmarker.task`;
const HAND_MODEL = `${MODELS}/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task`;
const SEG_MODEL = `${MODELS}/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`;

const GRID_W = 256; // labels are worked out on a grid this wide (the segmenter's own resolution)
const SHOWN = Object.values(PART).filter((p) => p !== PART.BACKGROUND && p !== PART.FACE);

const $ = (id) => document.getElementById(id);
const video = $("video"), view = $("parts"), vctx = view.getContext("2d");
const small = document.createElement("canvas"), sctx = small.getContext("2d", { willReadFrequently: true });
const handCanvas = document.createElement("canvas"), hctx = handCanvas.getContext("2d", { willReadFrequently: true });

let faceLm, handLm, segmenter;
let W = GRID_W, H = 144, aspect = 16 / 9;
let lastVideoTime = -1;
let seg = null; // segmenter class per grid pixel
let result = null; // { labels, under } from labelImage
let mouse = null; // { x, y } in camera coordinates, or null
let spotlight = null; // part id picked in the legend

// ---------- Setup ----------

async function start() {
  $("btnStart").disabled = true;
  try {
    setStatus("Loading face, hand and segmentation models…");
    const fileset = await FilesetResolver.forVisionTasks(WASM_URL);
    faceLm = await FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: FACE_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      numFaces: 1,
    });
    handLm = await HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: HAND_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      numHands: 2,
    });
    segmenter = await ImageSegmenter.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: SEG_MODEL, delegate: "GPU" },
      runningMode: "VIDEO",
      outputCategoryMask: true,
      outputConfidenceMasks: false,
    });

    setStatus("Asking for camera access…");
    video.srcObject = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
      audio: false,
    });
    await video.play();
    aspect = video.videoWidth / video.videoHeight;
    W = GRID_W;
    H = Math.round(GRID_W / aspect);
    for (const c of [view, small, handCanvas]) {
      c.width = W;
      c.height = H;
    }

    setStatus("Point at your nose, cheek or ear with your finger, or hover with the mouse.");
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    $("btnStart").disabled = false;
    setStatus(`Could not start: ${err.message}`);
  }
}

function buildLegend() {
  $("legend").innerHTML = SHOWN.map((id) => {
    const [r, g, b] = PART_INFO[id].color;
    return `<li data-id="${id}"><span class="swatch" style="background:rgb(${r},${g},${b})"></span>
      <span class="name">${PART_INFO[id].name}</span><span class="pct" id="pct${id}"></span></li>`;
  }).join("");
  $("legend").onclick = (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    const id = +li.dataset.id;
    spotlight = spotlight === id ? null : id;
    for (const el of $("legend").children) el.classList.toggle("on", +el.dataset.id === spotlight);
  };
}

const setStatus = (html) => ($("status").innerHTML = html);

// ---------- Per frame ----------

function loop() {
  requestAnimationFrame(loop);
  if (video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();

  // Segmenter works on a small copy of the frame.
  sctx.drawImage(video, 0, 0, W, H);
  segmenter.segmentForVideo(small, now, (r) => {
    const m = r.categoryMask;
    if (!m) return;
    const a = m.getAsUint8Array(); // only valid inside this callback, so copy it
    seg = m.width === W && m.height === H ? a.slice() : resample(a, m.width, m.height);
  });

  const lm = faceLm.detectForVideo(video, now).faceLandmarks?.[0];
  const geom = lm ? faceFrame(lm, aspect) : null;
  const hands = handLm.detectForVideo(video, now).landmarks ?? [];

  result = labelImage({ W, H, aspect, seg, hand: handMask(hands), geom });
  draw(result.labels);
  updateReadout(hands);
}

/** Nearest-neighbour resize of a class mask to W×H. */
function resample(a, w, h) {
  const out = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) out[y * W + x] = a[Math.floor((y * h) / H) * w + Math.floor((x * w) / W)];
  return out;
}

/** 1 where a hand is, from the hand skeletons. */
function handMask(hands) {
  hctx.clearRect(0, 0, W, H);
  hctx.strokeStyle = hctx.fillStyle = "#fff";
  hctx.lineCap = hctx.lineJoin = "round";
  for (const lm of hands) {
    const P = (i) => [lm[i].x * W, lm[i].y * H];
    hctx.lineWidth = Math.hypot(P(0)[0] - P(9)[0], P(0)[1] - P(9)[1]) * 0.32;
    hctx.beginPath();
    for (const [a, b] of HAND_BONES) {
      hctx.moveTo(...P(a));
      hctx.lineTo(...P(b));
    }
    hctx.stroke();
    hctx.beginPath();
    [0, 1, 2, 5, 9, 13, 17].forEach((i, k) => (k ? hctx.lineTo(...P(i)) : hctx.moveTo(...P(i))));
    hctx.fill();
  }
  const px = hctx.getImageData(0, 0, W, H).data;
  const mask = new Uint8Array(W * H);
  for (let i = 0; i < mask.length; i++) mask[i] = px[i * 4 + 3] > 127 ? 1 : 0;
  return mask;
}

function draw(labels) {
  const img = vctx.createImageData(W, H);
  const alpha = +$("rngOpacity").value * 255;
  const counts = new Uint32Array(PART_INFO.length);
  for (let i = 0; i < labels.length; i++) {
    const L = labels[i];
    counts[L]++;
    if (L === PART.BACKGROUND) continue;
    const [r, g, b] = PART_INFO[L].color;
    img.data.set([r, g, b, spotlight === null || spotlight === L ? alpha : alpha * 0.15], i * 4);
  }
  vctx.putImageData(img, 0, 0);
  for (const id of SHOWN) {
    const pct = (100 * counts[id]) / labels.length;
    $(`pct${id}`).textContent = pct >= 0.05 ? `${pct.toFixed(1)}%` : "";
  }
}

/** Show the part under your index fingertip (or the mouse). */
function updateReadout(hands) {
  const tip = hands[0]?.[8];
  const at = tip ? { x: tip.x, y: tip.y } : mouse;
  const part = at ? partAt(at) : null;
  $("pointing").textContent = part === null ? "–" : PART_INFO[part].name;
  for (const el of $("legend").children) el.classList.toggle("pointed", +el.dataset.id === part);

  const tag = $("tag");
  tag.hidden = part === null || part === PART.BACKGROUND;
  if (!tag.hidden) {
    const [sx, sy] = toScreen(at);
    tag.textContent = PART_INFO[part].name;
    tag.style.transform = `translate(${sx}px, ${sy}px)`;
  }
}

/** Part at camera point {x, y}, looking behind your hand (what your finger is on). */
function partAt({ x, y }) {
  if (!result || x < 0 || x >= 1 || y < 0 || y >= 1) return null;
  return result.under[Math.floor(y * H) * W + Math.floor(x * W)];
}

// The camera image fills the window (cropped like object-fit: cover) and is mirrored.
function coverScale() {
  return Math.max(innerWidth / video.videoWidth, innerHeight / video.videoHeight);
}
function toScreen({ x, y }) {
  const s = coverScale();
  return [innerWidth / 2 - (x - 0.5) * video.videoWidth * s, innerHeight / 2 + (y - 0.5) * video.videoHeight * s];
}
function toCamera(sx, sy) {
  const s = coverScale();
  return { x: 0.5 - (sx - innerWidth / 2) / (video.videoWidth * s), y: 0.5 + (sy - innerHeight / 2) / (video.videoHeight * s) };
}

// ---------- UI ----------

buildLegend();
$("btnStart").onclick = start;
addEventListener("mousemove", (e) => {
  mouse = e.target.closest("#panel") || !video.videoWidth ? null : toCamera(e.clientX, e.clientY);
});
addEventListener("mouseleave", () => (mouse = null));
addEventListener("keydown", (e) => {
  if (e.key.toLowerCase() === "h") $("panel").classList.toggle("hidden-panel");
});
