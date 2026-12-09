// Mirror Lab shell: one camera, three instruments, one menu.
// Switching instruments never restarts the camera or loses a calibration.

import { $, cam, video, startCamera, loadModel, nextFrame, say, showStatusOf, refit, clearOverlay, foldDock, dockFolded } from "./core.js?v=15";
import eye from "./mode-eye.js?v=15";
import pull from "./mode-pull.js?v=15";
import parts from "./mode-parts.js?v=15";

const MODES = { eye, pull, parts };
const body = document.body;
let mode = null;

// ---------- Instruments ----------

const modeFromHash = () => (MODES[location.hash.slice(1)] ? location.hash.slice(1) : "eye");

function open(id) {
  if (mode?.id === id) return;
  if (cam.on) mode?.leave();
  clearOverlay();
  mode = MODES[id];
  body.dataset.mode = id;
  for (const a of document.querySelectorAll(".modes a"))
    a.dataset.mode === id ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  for (const p of document.querySelectorAll("[data-panel]")) p.hidden = p.dataset.panel !== id;
  $("dockTitle").textContent = $("offTitle").textContent = mode.title;
  $("offIntro").textContent = mode.intro;
  document.title = `${mode.title} · Mirror Lab`;
  showStatusOf(id);
  refit($("dock"));
  if (cam.on) mode.enter();
}

for (const m of Object.values(MODES)) say(m.id, m.intro);
addEventListener("hashchange", () => open(modeFromHash()));
open(modeFromHash());

// ---------- Camera ----------

async function start() {
  $("btnStart").disabled = true;
  body.dataset.camera = "starting";
  const note = (text) => ($("startNote").textContent = text);
  $("camWord").textContent = "starting";
  try {
    note("Loading the face model…");
    await loadModel("face");
    note("Waiting for camera permission…");
    await startCamera();
    body.dataset.camera = "on";
    $("camWord").textContent = "on";
    refit($("dock"));
    mode.enter();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    body.dataset.camera = "off";
    $("btnStart").disabled = false;
    $("camWord").textContent = "off";
    $("startNote").textContent =
      err.name === "NotAllowedError"
        ? "The camera is blocked for this page. Allow it from the camera icon in the address bar, then try again."
        : err.name === "NotFoundError"
          ? "No camera was found. Plug one in, then try again."
          : `Could not start: ${err.message}. Check your connection, then try again.`;
  }
}

let lastVideoTime = -1;
let slowFor = 0; // seconds in a row under 10 fps
let frames = 0, fpsT = performance.now();

function loop(t) {
  requestAnimationFrame(loop);
  const fresh = video.currentTime !== lastVideoTime;
  if (fresh) {
    lastVideoTime = video.currentTime;
    nextFrame();
    if (++frames && t - fpsT > 1000) {
      const fps = Math.round((frames * 1000) / (t - fpsT));
      $("fps").textContent = fps;
      slowFor = fps < 10 ? slowFor + 1 : 0; // a pause while a model loads does not count
      $("fps").parentElement.classList.toggle("slow", slowFor >= 3);
      frames = 0;
      fpsT = t;
    }
  }
  mode.frame(t, fresh);
}

// ---------- Chrome: hide, collapse, keyboard ----------

function setBare(on) {
  body.classList.toggle("bare", on);
  $("btnShow").hidden = !on;
}

// In a small window the open panel would reach the face, so it starts folded
// down to its main reading.
foldDock(matchMedia("(max-width: 1120px)").matches);

// Each slider shows its value.
for (const input of document.querySelectorAll(".slider input")) {
  const out = input.parentElement.querySelector("output");
  const show = () => (out.textContent = out.dataset.unit === "%" ? `${Math.round(input.value * 100)}%` : input.value);
  input.addEventListener("input", show);
  show();
}

$("btnStart").onclick = start;
$("btnHide").onclick = () => setBare(true);
$("btnShow").onclick = () => setBare(false);
$("btnCollapse").onclick = () => foldDock(!dockFolded());

addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "escape") {
    if (!(cam.on && mode.cancel?.()) && body.classList.contains("bare")) setBare(false);
  } else if (k === "h") setBare(!body.classList.contains("bare"));
  else if (k === "1" || k === "2" || k === "3") location.hash = Object.keys(MODES)[+k - 1];
  else if (cam.on) mode.key?.(k);
});
