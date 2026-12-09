// Mirror Lab shell: one camera, three instruments, one menu.
// Switching instruments never restarts the camera or loses a calibration.

import { $, cam, video, startCamera, loadModel, nextFrame, say, showStatusOf, refit, clearOverlay } from "./core.js?v=13";
import eye from "./mode-eye.js?v=13";
import pull from "./mode-pull.js?v=13";
import parts from "./mode-parts.js?v=13";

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
  $("dockTitle").textContent = mode.title;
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
  const note = (text) => (($("startNote").textContent = text), ($("camState").textContent = text));
  try {
    note("Loading the face model…");
    await loadModel("face");
    note("Waiting for camera permission…");
    await startCamera();
    body.dataset.camera = "on";
    $("camState").textContent = "Camera on";
    mode.enter();
    requestAnimationFrame(loop);
  } catch (err) {
    console.error(err);
    body.dataset.camera = "off";
    $("btnStart").disabled = false;
    $("camState").textContent = "Camera off";
    $("startNote").textContent =
      err.name === "NotAllowedError"
        ? "The camera is blocked for this page. Allow it from the camera icon in the address bar, then try again."
        : err.name === "NotFoundError"
          ? "No camera was found. Plug one in, then try again."
          : `Could not start: ${err.message}. Check your connection, then try again.`;
  }
}

let lastVideoTime = -1;
let frames = 0, fpsT = performance.now();

function loop(t) {
  requestAnimationFrame(loop);
  const fresh = video.currentTime !== lastVideoTime;
  if (fresh) {
    lastVideoTime = video.currentTime;
    nextFrame();
    if (++frames && t - fpsT > 1000) {
      $("fps").textContent = Math.round((frames * 1000) / (t - fpsT));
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

function toggleDock() {
  const collapsed = $("dock").classList.toggle("collapsed");
  $("btnCollapse").setAttribute("aria-expanded", !collapsed);
  $("btnCollapse").setAttribute("aria-label", collapsed ? "Expand panel" : "Collapse panel");
  $("btnCollapse").title = collapsed ? "Expand panel" : "Collapse panel";
  if (!collapsed) refit($("dock"));
}

// On a small screen the panel would cover the face, so it starts folded away.
if (matchMedia("(max-width: 800px)").matches) toggleDock();

$("btnStart").onclick = start;
$("btnHide").onclick = () => setBare(true);
$("btnShow").onclick = () => setBare(false);
$("btnCollapse").onclick = toggleDock;

addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const k = e.key.toLowerCase();
  if (k === "escape") {
    if (!(cam.on && mode.cancel?.()) && body.classList.contains("bare")) setBare(false);
  } else if (k === "h") setBare(!body.classList.contains("bare"));
  else if (k === "1" || k === "2" || k === "3") location.hash = Object.keys(MODES)[+k - 1];
  else if (cam.on) mode.key?.(k);
});
