// Body parts: colour each part of you live (nose, cheeks, ears, hair, neck, hands…).

import { $, cam, video, detect, loadModel, models, say, setReading, toScreen, toCamera } from "./core.js?v=14";
import { HAND_BONES } from "./hand.js?v=14";
import { PART, PART_INFO, faceFrame, labelImage } from "./parts.js?v=14";

const GRID_W = 256; // labels are worked out on a grid this wide (the segmenter's own resolution)
const SHOWN = Object.values(PART).filter((p) => p !== PART.BACKGROUND && p !== PART.FACE);

const view = $("partsView"), vctx = view.getContext("2d");
const small = document.createElement("canvas"), sctx = small.getContext("2d", { willReadFrequently: true });
const handCanvas = document.createElement("canvas"), hctx = handCanvas.getContext("2d", { willReadFrequently: true });

let W = GRID_W, H = 144, aspect = 16 / 9;
let active = false, ready = false;
let seg = null; // segmenter class per grid pixel
let result = null; // { labels, under } from labelImage
let mouse = null; // { x, y } in camera coordinates, or null
let spotlight = null; // part id picked in the legend

// ---------- Setup ----------

/** Open the instrument: load the hand and segmentation models (once). */
async function enter() {
  active = true;
  try {
    if (!models.hands || !models.segmenter) status("Loading the hand and segmentation models…");
    await Promise.all([loadModel("hands"), loadModel("segmenter")]);
    if (!active) return;
    aspect = cam.aspect;
    W = GRID_W;
    H = Math.round(GRID_W / aspect);
    for (const c of [view, small, handCanvas]) {
      c.width = W;
      c.height = H;
    }
    ready = true;
    status("Point at your nose, cheek or ear with a finger, or hover with the mouse.");
  } catch (err) {
    console.error(err);
    status(`Body parts could not start: ${err.message}. Check your connection, then open this instrument again.`);
  }
}

function leave() {
  active = ready = false;
  $("tag").hidden = true;
  mouse = null;
}

function buildLegend() {
  $("legend").innerHTML = SHOWN.map((id) => {
    const [r, g, b] = PART_INFO[id].color;
    return `<li data-id="${id}"><button type="button" aria-pressed="false">
      <span class="swatch" style="background:rgb(${r},${g},${b})"></span>
      <span class="name">${PART_INFO[id].name}</span><span class="pct" id="pct${id}"></span></button></li>`;
  }).join("");
  $("legend").onclick = (e) => {
    const li = e.target.closest("li");
    if (!li) return;
    const id = +li.dataset.id;
    spotlight = spotlight === id ? null : id;
    for (const el of $("legend").children)
      el.firstElementChild.setAttribute("aria-pressed", +el.dataset.id === spotlight);
  };
}

const status = (html) => say("parts", html);

// ---------- Per frame ----------

function frame(t, fresh) {
  if (!ready || !fresh) return;
  const now = performance.now();

  // Segmenter works on a small copy of the frame.
  sctx.drawImage(video, 0, 0, W, H);
  models.segmenter.segmentForVideo(small, now, (r) => {
    const m = r.categoryMask;
    if (!m) return;
    const a = m.getAsUint8Array(); // only valid inside this callback, so copy it
    seg = m.width === W && m.height === H ? a.slice() : resample(a, m.width, m.height);
  });

  const lm = detect("face", now)?.faceLandmarks?.[0];
  const geom = lm ? faceFrame(lm, aspect) : null;
  const hands = detect("hands", now)?.landmarks ?? [];

  result = labelImage({ W, H, aspect, seg, hand: handMask(hands), geom });
  const counts = draw(result.labels);
  updateReadout(hands, counts, !!lm);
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
    const text = pct >= 0.05 ? `${pct.toFixed(1)}%` : "";
    const el = $(`pct${id}`);
    if (el.textContent !== text) el.textContent = text;
  }
  return counts;
}

/** Show the part under your index fingertip (or the mouse). */
function updateReadout(hands, counts, faceFound) {
  const tip = hands[0]?.[8];
  const at = tip ? { x: tip.x, y: tip.y } : mouse;
  let part = at ? partAt(at) : null;
  if (part === PART.BACKGROUND) part = null;
  for (const el of $("legend").children) el.classList.toggle("pointed", +el.dataset.id === part);

  if (part === null) {
    setReading("partsPointing", "—", "", tip ? "Background" : "Point at a part");
    setReading("partsShare", "—", "", "Of the picture");
  } else {
    const share = (100 * counts[part]) / (W * H);
    setReading("partsPointing", PART_INFO[part].name, "ok", tip ? "Fingertip is on" : "Mouse is on");
    setReading("partsShare", `${share.toFixed(1)}%`, "", "Of the picture");
  }
  if (faceFound) setReading("partsFace", "FOUND", "ok", "Face");
  else setReading("partsFace", "NOT FOUND", "warn", "Face the camera");

  const tag = $("tag");
  tag.hidden = part === null;
  if (!tag.hidden) {
    const [sx, sy] = toScreen(at.x, at.y);
    tag.textContent = PART_INFO[part].name;
    tag.style.transform = `translate(${sx}px, ${sy}px)`;
  }
}

/** Part at camera point {x, y}, looking behind your hand (what your finger is on). */
function partAt({ x, y }) {
  if (!result || x < 0 || x >= 1 || y < 0 || y >= 1) return null;
  return result.under[Math.floor(y * H) * W + Math.floor(x * W)];
}

// ---------- UI ----------

buildLegend();
addEventListener("mousemove", (e) => {
  mouse = !ready || e.target.closest(".chrome") ? null : toCamera(e.clientX, e.clientY);
});
document.documentElement.addEventListener("mouseleave", () => (mouse = null));

export default {
  id: "parts",
  title: "Body parts",
  intro: "Every part of you is coloured and named live: nose, cheeks, ears, hair, neck, hands.",
  enter,
  leave,
  frame,
};
