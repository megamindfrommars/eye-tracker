// Face pull: pinch your face in front of the camera and stretch it like rubber.
// MediaPipe finds the face and hands; a WebGL shader warps the camera image.

import { $, cam, video, detect, loadModel, models, say, setReading } from "./core.js?v=18";
import { HAND_BONES, THUMB_TIP, INDEX_TIP, isPinching, pinchPoint } from "./hand.js?v=18";
import { FACE_OVAL, PART, PART_INFO, faceFrame, inFace, classifyFace, stiffPartAt, stiffShapes, noseBlock, onNose, aboveNose } from "./parts.js?v=18";

const MAX_PULLS = 4; // pulls the shader handles at once (held + springing back)
// Real skin only stretches so far, then slips out of your fingers. The skin
// always stays between the fingers until it does. The limit is a slider, in
// face-widths, and it is lower where there is little loose skin to stretch
// (next to an eye, the nose or the lips): at most MAX_RATIO times that skin.
const MAX_RATIO = 2.5;
// The lower part of the nose keeps its shape and moves with the fingers, and
// the skin around it stretches. It goes as far as the stretch limit, like a
// cheek, but slips sooner where that would smear the picture:
const NOSE = {
  stretch: 1.2, // at most this many times the skin behind it, which stretches
  lean: 2.1, // and this many times the skin to either side, which leans over
  gap: 0.03, // and it stops this far (face-widths) short of an eye, the top of the bridge or the edge of the face
};
const NOSE_LIFT = 0.12; // how far up the bridge the stiff part can reach, in eye distances
// Fingers cannot close on a nose, so resting them on either side of it takes hold of it.
const NOSE_HOLD_MS = 120; // how long they must rest there
const NOSE_HOLD_GAP = 0.35; // how much wider than the nose the fingertips may be, in eye distances
const NOSE_LET_GO = 0.45; // opening the fingers this much (eye distances) lets go again
const FINGER_WIDTH = 0.24; // width of a finger, as a fraction of the hand's size
const HAND_GRACE_MS = 200; // keep holding through brief tracking dropouts
const PATCH = 0.34; // size of the patch of skin a pinch moves, in face-widths
const FACE_EDGES = [234, 454]; // landmarks at the left and right edge of the face

const canvas = $("pullView");
const mask = document.createElement("canvas"), mctx = mask.getContext("2d");

let gl = null, uni, texVideo, texMask;
let aspect = 16 / 9;
let active = false, ready = false;
let lastT = 0;

// Positions use "A-space": x scaled by the image aspect ratio, y from 0 (top) to 1,
// so distances are the same horizontally and vertically.
let face = null; // { lm, box, width }
const hands = new Map(); // id -> { p, pinched, grab, seen, hold, onNoseSince }
let fakeHands = null; // hand landmarks supplied by a test instead of the camera
let springs = []; // released grabs bouncing back

const A = (pt) => [pt.x * aspect, pt.y];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const status = (html) => say("pull", html);

// ---------- Setup ----------

/** Open the instrument: load the hand model (once) and set up the warp. */
async function enter() {
  active = true;
  try {
    if (!models.hands) status("Loading the hand model…");
    await loadModel("hands");
    if (!active) return;
    if (!gl) {
      aspect = cam.aspect;
      mask.width = 640; // sharp enough that stretched skin has a crisp outline
      mask.height = Math.round(640 / aspect);
      initGL();
      addEventListener("resize", resize);
    }
    resize();
    ready = true;
    status("Pinch your cheek, or hold your nose between thumb and index finger, then pull.");
  } catch (err) {
    console.error(err);
    status(`Face pull could not start: ${err.message}. Check your connection, then open this instrument again.`);
  }
}

function leave() {
  active = ready = false;
  hands.clear();
  springs = [];
  showReadings(0);
}

// ---------- WebGL warp ----------

const VERTEX = `
attribute vec2 aPos;
varying vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

// For each screen pixel, look up which camera pixel should be shown there.
//
// Each pull is a "rubber tent". Along the pull direction (s), measured from
// the grab point:
//   - behind the grab (s < 0): the skin stretches out toward the fingers,
//     taking up the gap, so the face stays attached instead of sliding;
//   - under the fingers (s = pull length): the skin that was grabbed;
//   - just ahead of the fingers: the pinched skin, then back to normal.
// Across the pull (t), the effect fades out, narrowing toward the fingers.
// Pixels only move along the pull direction, and their order never reverses,
// so the image can't tear or fold however far you pull.
//
// The mask texture holds hands (red), the face outline (green) and stiff parts
// (blue: eyes, lips, nose). Only face pixels are ever moved, so the background
// and hands stay exactly as they are; stiff parts keep their shape, so pulling
// a cheek doesn't drag the mouth or an eye along.
//
// A pinch on the nose works differently, because a nose is not loose skin:
// its lower part (tip, wings and nostrils) moves in one piece with the
// fingers. The skin around it stretches back to where it is held: the top of
// the bridge, the lips and the edge of the face. The nose stands out from the
// face, so pulled down it slides over the lips instead of dragging them.
const FRAGMENT = `
precision highp float;
#define N ${MAX_PULLS}
uniform sampler2D uVideo;
uniform sampler2D uMask;
uniform vec2 uScale, uOffset;
uniform float uAspect;
uniform vec2 uGrab[N];   // where the skin was grabbed (follows the face)
uniform vec2 uPull[N];   // how far it has been pulled
uniform float uRadius[N]; // size of the grabbed patch
uniform float uBack[N];   // how much skin behind the grab stretches (stops short of stiff parts and the face edge)
uniform float uFront[N];  // how much skin ahead of the fingers bunches up (the rest of the face, up to its edge)
uniform float uNose[N];   // 1 if this pull moves the nose; then uGrab is the middle of the nose
uniform vec3 uShape[N];   // nose: its outline, a x*x + 2 b x*y + c y*y = 1, along (x) and across (y) the pull
uniform vec2 uSide[N];    // nose: how far the move reaches to either side of it
uniform vec3 uDown;       // down the face (xy), and how far along that the tip of the nose is (z)
varying vec2 vUv;

const float EASE = 0.3; // fraction of the stretch that eases in, so it has no crease

// How far the pixel at (s, t) has moved along the pull, for a pull of length L.
float tent(float s, float t, float L, float r, float back, float front) {
  float along;
  if (s <= -back) {
    along = 0.0;
  } else if (s <= L) {
    float x = (s + back) / (L + back);
    float h = x < EASE ? x * x / (2.0 * EASE) : x - EASE / 2.0;
    along = L * h / (1.0 - EASE / 2.0);
  } else {
    // Skin ahead of the fingers bunches up. Pulled off the edge of the face,
    // there is little skin ahead, so the tent peaks right at the fingertips.
    float e = (s - L) / front;
    along = L * exp(-e * e);
  }
  // Across the pull it is a tent: wide and rounded where it leaves the face,
  // narrowing to a sharp ridge at the fingers.
  float u = clamp(s / L, 0.0, 1.0);
  float w = r * (1.0 - 0.55 * u);
  float soft = w * (1.0 - 0.85 * u);
  return along * exp(-2.0 * (sqrt(t * t + soft * soft) - soft) / w);
}

float ease(float x) {
  return (x < EASE ? x * x / (2.0 * EASE) : x - EASE / 2.0) / (1.0 - EASE / 2.0);
}

// The same, easing out as well: no crease where the stretched skin meets the nose.
const float EASE_OUT = 0.2;
float ease2(float x) {
  float k = 1.0 - EASE / 2.0 - EASE_OUT / 2.0;
  if (x < EASE) return x * x / (2.0 * EASE * k);
  if (x > 1.0 - EASE_OUT) return 1.0 - (1.0 - x) * (1.0 - x) / (2.0 * EASE_OUT * k);
  return (x - EASE / 2.0) / k;
}

// How far the pixel at q has moved along a nose pull of length L. q is measured
// from where the middle of the nose is now, along (x) and across (y) the pull.
// On the nose itself that is the whole pull. Around it the move fades out:
// quickly ahead, where the skin bunches up, further to the sides, and furthest
// behind, where the skin stretches back to where it is held.
// rigid is 1 on the nose and neck is 1 on the stretched part straight behind
// it. Both stand out from the face, so they slide over the lips instead of
// stopping at them.
float nose(vec2 q, float L, vec3 e, float behind, float front, vec2 side, out float rigid, out float neck) {
  float f = sqrt(e.x * q.x * q.x + 2.0 * e.y * q.x * q.y + e.z * q.y * q.y); // 1 on the nose's outline
  float rho = length(q);
  vec2 u = q / max(rho, 1e-6);
  // Its outline is soft, and softest ahead, where what the nose is pulled over
  // shows through like its shadow.
  rigid = 1.0 - smoothstep(1.0, 1.1 + 0.25 * max(u.x, 0.0), f);
  neck = 0.0;
  if (f <= 1.0) return L;
  float along = u.x > 0.0 ? front : behind, across = u.y < 0.0 ? side.x : side.y;
  float reach = 1.0 / length(vec2(u.x / along, u.y / across)); // how far the move reaches in this direction
  float w = ease2(clamp(1.0 - rho * (1.0 - 1.0 / f) / reach, 0.0, 1.0));
  // The stretched part straight behind the nose, as far back as it is still
  // mostly pulled along.
  float wide = sqrt(e.x / (e.x * e.z - e.y * e.y)); // half the nose's width across the pull
  neck = step(q.x, 0.0) * (1.0 - smoothstep(0.75 * wide, wide, abs(q.y))) * smoothstep(0.35, 0.65, w);
  return L * w;
}

float gNose;  // set by skinMove: how much of a nose pull reaches p (1 on the nose itself)
float gRigid; // whether p is on the moved nose, or on the stretched part of it that lies over the lips
float gHold;  // and how much the lips or an eye hold the skin at p still

// How the skin at p has moved (xy) and how far it is lifted off the face (z).
// Stiff parts (eyes, lips, nose) stay where they are.
vec3 skinMove(vec2 p) {
  vec3 m = vec3(0.0);
  gNose = 0.0;
  gRigid = 0.0;
  gHold = 0.0;
  float moved = 0.0;
  float stiff = texture2D(uMask, vec2(p.x / uAspect, p.y)).b;
  for (int i = 0; i < N; i++) {
    float L = length(uPull[i]);
    if (L < 1e-5) continue;
    vec2 n = uPull[i] / L;
    vec2 q = p - uGrab[i];
    float s = dot(q, n), t = dot(q, vec2(-n.y, n.x));
    if (uNose[i] > 0.5) {
      float rigid, neck;
      float a = nose(vec2(s - L, t), L, uShape[i], uBack[i], uFront[i], uSide[i], rigid, neck);
      // Below the nose, its stretched part covers the lips like the nose itself.
      rigid = max(rigid, neck * smoothstep(0.0, 0.02, dot(p, uDown.xy) - uDown.z));
      // Only the lips and eyes themselves hold still for a nose, not the skin
      // around them. The picture fades over to them: see main.
      float hold = smoothstep(0.5, 0.9, stiff) * (1.0 - rigid);
      m += vec3(n * a, 0.4 * a * (1.0 - hold));
      gNose = max(gNose, max(rigid, a / L));
      gRigid = max(gRigid, rigid);
      gHold += hold * a; // weighed by how far each pull moves p, so one that is nearly over does not count
      moved += a;
    } else {
      float a = tent(s, t, L, uRadius[i], uBack[i], uFront[i]);
      m += vec3(n * a, abs(a)) * (1.0 - stiff);
    }
  }
  gHold /= max(moved, 1e-6);
  return m;
}

// The mask's red holds the hand twice: the first half is the hand with a margin
// around it, the second half the fingers alone. Skin stops at the margin. A
// pulled nose, and the skin that moves with it, shows right up to the fingers:
// the margin would hide most of a nose and leave a seam around them.
float handAt(float red, float nose) {
  return mix(clamp(2.0 * red, 0.0, 1.0), clamp(2.0 * red - 1.0, 0.0, 1.0), nose);
}

const float SHADE = 0.2;   // how much lighter or darker the slopes of lifted skin get (light from above)
const float SHADOW = 0.03; // how far below a lifted flap its shadow falls

void main() {
  vec2 img = vec2(vUv.x, 1.0 - vUv.y) * uScale + uOffset; // camera coords, y down
  vec2 p = vec2(img.x * uAspect, img.y);
  vec3 m0 = skinMove(p);
  float nose = gNose, rigid = gRigid, hold = gHold;
  vec2 suv = clamp(vec2((p.x - m0.x) / uAspect, p.y - m0.y), 0.0, 1.0);
  vec3 warped = texture2D(uVideo, suv).rgb;
  vec3 real = texture2D(uVideo, img).rgb;
  vec4 mSrc = texture2D(uMask, suv);
  float skin = mSrc.g * (1.0 - handAt(mSrc.r, nose)); // fetched pixel is face, not hand
  if (nose > 1e-4) {
    // A nose can be pulled right over the lips. They, and an eye, hold the
    // skin on their far side still: skin that would have had to cross them,
    // or would be a second copy of them, stays as it is.
    vec2 back = vec2(m0.x / uAspect, m0.y);
    vec2 here = vec2(p.x / uAspect, p.y);
    float held = max(mSrc.b, max(texture2D(uMask, here - back * 0.33).b, texture2D(uMask, here - back * 0.67).b));
    skin *= (1.0 - hold) * (1.0 - (1.0 - rigid) * smoothstep(0.5, 0.9, held));
  }

  if (m0.z > 1e-4) {
    // Shading: the lifted skin is a raised fold, lit from above. The side of
    // the fold that faces up gets a little lighter, the side facing down darker.
    float e = 0.004;
    vec3 mx = skinMove(p + vec2(e, 0.0)), my = skinMove(p + vec2(0.0, e));
    vec2 slope = vec2(mx.z - m0.z, my.z - m0.z) / e;
    warped *= 1.0 + SHADE * slope.y / sqrt(1.0 + dot(slope, slope));
    // Stretch: how much the skin's area has grown. Stretched skin goes paler.
    vec2 jx = vec2(1.0, 0.0) - (mx.xy - m0.xy) / e, jy = vec2(0.0, 1.0) - (my.xy - m0.xy) / e;
    float thin = clamp(1.0 - (jx.x * jy.y - jx.y * jy.x), 0.0, 0.6);
    warped = mix(warped, warped * vec3(1.05, 0.98, 0.96) + 0.05, thin * 0.4);
  }
  vec3 col = mix(real, warped, skin);

  // Soft shadow of a lifted flap on whatever is just below it.
  vec2 above = p - vec2(0.0, SHADOW);
  vec3 ma = skinMove(above);
  vec2 aSrc = vec2((above.x - ma.x) / uAspect, above.y - ma.y);
  float flapAbove = smoothstep(0.0, 0.06, ma.z) * texture2D(uMask, clamp(aSrc, 0.0, 1.0)).g;
  col *= 1.0 - 0.25 * flapAbove * (1.0 - smoothstep(0.0, 0.03, m0.z));

  float hand = handAt(texture2D(uMask, img).r, nose);
  gl_FragColor = vec4(mix(col, real, hand), 1.0);
}`;

function initGL() {
  gl = canvas.getContext("webgl");
  if (!gl) throw new Error("WebGL is not available in this browser");

  const shader = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    return s;
  };
  const prog = gl.createProgram();
  gl.attachShader(prog, shader(gl.VERTEX_SHADER, VERTEX));
  gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FRAGMENT));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
  gl.useProgram(prog);

  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const aPos = gl.getAttribLocation(prog, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  uni = {};
  for (const n of ["uVideo", "uMask", "uScale", "uOffset", "uAspect", "uGrab", "uPull", "uRadius", "uBack", "uFront", "uNose", "uShape", "uDown", "uSide"])
    uni[n] = gl.getUniformLocation(prog, n);

  const makeTex = (unit) => {
    const t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    return t;
  };
  texVideo = makeTex(0);
  texMask = makeTex(1);
  drawMask([]);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
  gl.uniform1i(uni.uVideo, 0);
  gl.uniform1i(uni.uMask, 1);
  gl.uniform1f(uni.uAspect, aspect);
}

/** Fill the window with the camera image, cropping the overflow (like object-fit: cover). */
function resize() {
  const dpr = devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * dpr);
  canvas.height = Math.round(innerHeight * dpr);
  gl.viewport(0, 0, canvas.width, canvas.height);
  const s = Math.max(innerWidth / video.videoWidth, innerHeight / video.videoHeight);
  const fx = innerWidth / (video.videoWidth * s), fy = innerHeight / (video.videoHeight * s);
  gl.uniform2f(uni.uScale, fx, fy);
  gl.uniform2f(uni.uOffset, 0.5 - fx / 2, 0.5 - fy / 2);
}

/** Mask texture: face outline in green (the only part that stretches), hands in red (drawn on top). */
function drawMask(handList) {
  const W = mask.width, H = mask.height;
  mctx.globalCompositeOperation = "source-over";
  mctx.filter = "none";
  mctx.fillStyle = "#000";
  mctx.fillRect(0, 0, W, H);
  mctx.globalCompositeOperation = "lighter";

  if (face) {
    // The face outline sits slightly inside the real edge of the cheeks, so grow
    // it a little; otherwise a strip of cheek stays behind when the skin moves.
    mctx.filter = "blur(1px)";
    mctx.strokeStyle = mctx.fillStyle = "#0f0";
    mctx.lineJoin = "round";
    mctx.lineWidth = face.width * 0.04 * H;
    mctx.beginPath();
    FACE_OVAL.forEach((i, k) => {
      const x = face.lm[i].x * W, y = face.lm[i].y * H;
      k ? mctx.lineTo(x, y) : mctx.moveTo(x, y);
    });
    mctx.closePath();
    mctx.fill();
    mctx.stroke();
  }

  if (face?.geom) {
    const pulled = new Set(activePulls().map((g) => g.partId));
    const k = H; // A-space -> mask pixels (x * aspect * H = x * W)
    mctx.filter = "blur(8px)";
    mctx.strokeStyle = mctx.fillStyle = "#00f";
    mctx.lineJoin = "round";
    mctx.lineWidth = face.width * 0.08 * k; // a margin around each part
    for (const sh of stiffShapes(face.geom)) {
      if (pulled.has(sh.part)) continue; // you're pulling it on purpose
      mctx.beginPath();
      if (sh.ellipse) {
        const e = sh.ellipse;
        mctx.ellipse(e.c[0] * k, e.c[1] * k, e.rx * k, e.ry * k, e.angle, 0, Math.PI * 2);
      } else {
        sh.poly.forEach(([x, y], i) => (i ? mctx.lineTo(x * k, y * k) : mctx.moveTo(x * k, y * k)));
        mctx.closePath();
      }
      mctx.fill();
      mctx.stroke();
    }
  }

  // The hand goes in twice, half red each time: once with a margin around it
  // (so no finger is ever dragged along with the skin), once at its own width.
  mctx.filter = "blur(3px)";
  mctx.lineCap = mctx.lineJoin = "round";
  for (const lm of handList) {
    const P = (i) => [lm[i].x * W, lm[i].y * H];
    const size = Math.hypot(P(0)[0] - P(9)[0], P(0)[1] - P(9)[1]);
    for (const [colour, width] of [["#800000", 0.32], ["#7f0000", FINGER_WIDTH]]) {
      mctx.strokeStyle = mctx.fillStyle = colour;
      mctx.lineWidth = size * width;
      mctx.beginPath();
      for (const [a, b] of HAND_BONES) {
        mctx.moveTo(...P(a));
        mctx.lineTo(...P(b));
      }
      mctx.stroke();
      mctx.beginPath(); // palm
      [0, 1, 2, 5, 9, 13, 17].forEach((i, k) => (k ? mctx.lineTo(...P(i)) : mctx.moveTo(...P(i))));
      mctx.fill();
    }
  }
}

// ---------- Tracking ----------

/** Called every animation frame; `fresh` is true when the camera has a new image. */
function frame(t, fresh) {
  if (!ready) return;
  const dt = Math.min((t - lastT) / 1000, 0.05);
  lastT = t;
  if (fresh) {
    track(performance.now());
    gl.activeTexture(gl.TEXTURE0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
  }
  step(dt);
  render();
}

// Running both models on every frame is slow, so they take turns: hands (which
// drive the pull) on 2 of every 3 frames, the face (smoothed anyway) on the third.
let frameNo = 0;
function track(now) {
  if (frameNo++ % 3 === 0 || !face) detectFace(now);
  else detectHands(now);
}

function detectFace(now) {
  const lm = detect("face", now)?.faceLandmarks?.[0];
  if (lm) {
    const box = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
    for (let i = 0; i < 468; i++) {
      const [x, y] = A(lm[i]);
      box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
    }
    face = { lm, box, width: len(sub(A(lm[FACE_EDGES[1]]), A(lm[FACE_EDGES[0]]))), geom: faceFrame(lm, aspect) };
  }
  if (lm) setReading("pullFace", "FOUND", "ok", "Face");
  else setReading("pullFace", face ? "HIDDEN" : "NOT FOUND", "warn", face ? "Face, last position" : "Face the camera");
}

function detectHands(now) {
  const hr = detect("hands", now);
  const list = fakeHands ?? hr?.landmarks ?? [];
  drawMask(list);
  gl.activeTexture(gl.TEXTURE1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);

  const used = new Set();
  list.forEach((hl, i) => {
    let id = (fakeHands ? null : hr.handednesses?.[i]?.[0]?.categoryName) ?? "hand";
    if (used.has(id)) id += i;
    used.add(id);
    let h = hands.get(id);
    if (!h) hands.set(id, (h = { p: null, pinched: false, grab: null, seen: 0 }));
    h.seen = now;
    const pp = A(pinchPoint(hl));
    h.p = h.p ? [h.p[0] + 0.6 * (pp[0] - h.p[0]), h.p[1] + 0.6 * (pp[1] - h.p[1])] : pp;
    const was = h.pinched;
    if (h.hold) {
      // Holding the nose: the fingers cannot close on it, so opening them lets go.
      const gap = len(sub(A(hl[THUMB_TIP]), A(hl[INDEX_TIP]))) / h.hold.D;
      h.hold.least = Math.min(h.hold.least, gap);
      if (!h.grab) {
        // The nose slipped away, so the hold is over. Fingers that closed as
        // it went have not pinched anything new.
        h.hold = null;
        h.pinched = isPinching(hl, false);
      } else {
        if (gap > h.hold.least + NOSE_LET_GO) h.hold = null;
        h.pinched = !!h.hold;
      }
    } else {
      h.pinched = isPinching(hl, was);
      const gap = !h.pinched && noseHeld(hl, h, now);
      if (gap) {
        h.pinched = true;
        h.hold = { D: face.geom.D, least: gap / face.geom.D };
      }
    }
    if (h.pinched && !was) {
      grab(h, !!h.hold);
      if (!h.grab) h.hold = null; // nothing there to hold
    }
    if (!h.pinched && was) release(h);
  });
  for (const [id, h] of hands)
    if (now - h.seen > HAND_GRACE_MS) {
      release(h);
      hands.delete(id);
    }

  showReadings(list.length);
}

/** The reading ladder: what is being pulled, how far, and how many hands are in view. */
function showReadings(seen) {
  const held = [...hands.values()].filter((h) => h.grab);
  if (held.length) {
    const far = Math.max(...held.map((h) => len(h.grab.d))) / (face?.width ?? 0.3);
    setReading("pullPart", held.map((h) => h.grab.part).join(" + "), "ok", "Pulling");
    setReading("pullStretch", `${Math.round(100 * far)}%`, "", "Of face width");
  } else {
    setReading("pullPart", "—", "", seen ? "Pinch to pull" : "Show a hand");
    setReading("pullStretch", "0%", "", "Of face width");
  }
  setReading("pullHands", String(seen), "", seen === 1 ? "Hand in view" : "Hands in view");
}

/**
 * A nose cannot be pinched shut, so resting thumb and index finger on either
 * side of it takes hold of it. Returns the gap between the fingertips once
 * they have rested there for NOSE_HOLD_MS, otherwise 0.
 */
function noseHeld(hl, h, now) {
  const g = face?.geom;
  if (g) {
    const a = A(hl[THUMB_TIP]), b = A(hl[INDEX_TIP]), gap = len(sub(a, b));
    const [u, v] = g.uv([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); // the point between the fingertips
    if (
      Math.abs(u) < 0.6 * g.noseHalf && v > g.vBridge + 0.1 && v < g.vNoseTip + 0.25 &&
      gap < (2 * g.noseHalf + NOSE_HOLD_GAP) * g.D
    ) {
      h.onNoseSince ??= now;
      return now - h.onNoseSince >= NOSE_HOLD_MS ? gap : 0;
    }
  }
  h.onNoseSince = null;
  return 0;
}

/**
 * Start holding the skin under the pinch. It's attached to the nearest face point.
 * holdsNose: the fingers are around the nose rather than pinched together.
 */
function grab(h, holdsNose = false) {
  if (!face) return;
  let P = h.p;
  const pad = face.width * 0.1, b = face.box;
  if (P[0] < b.x0 - pad || P[0] > b.x1 + pad || P[1] < b.y0 - pad || P[1] > b.y1 + pad) return; // pinching the background does nothing
  if (face.geom && !inFace(P, face.geom)) {
    // A pinch just off the edge of the face takes hold of the edge.
    const c = face.geom.toA(0, 0.9); // middle of the face
    let q = null;
    for (let k = 1; k <= 20 && !q; k++) {
      const t = [P[0] + ((c[0] - P[0]) * k) / 20, P[1] + ((c[1] - P[1]) * k) / 20];
      if (inFace(t, face.geom)) q = t;
    }
    if (!q || len(sub(q, P)) > 1.5 * pad) return;
    P = q;
  }
  const g = { anchor: 0, off: [0, 0], g: [...P], d: [0, 0], v: [0, 0] };
  let best = Infinity;
  for (let i = 0; i < 468; i++) {
    const q = A(face.lm[i]);
    const d2 = (q[0] - P[0]) ** 2 + (q[1] - P[1]) ** 2;
    if (d2 < best) [best, g.anchor] = [d2, i];
  }
  g.off = sub(P, A(face.lm[g.anchor]));
  g.partId = face.geom && inFace(P, face.geom) ? classifyFace(P, face.geom) : null;
  if (face.geom && (holdsNose || g.partId === PART.NOSE || onNose(P, face.geom))) {
    // Anywhere on the nose takes hold of the ball of the nose. If the fingers
    // are a little up the bridge, that part comes along in one piece too.
    const b = noseBlock(face.geom);
    g.nose = { lift: Math.min(NOSE_LIFT, Math.max(0, b.v - b.rv - face.geom.uv(P)[1] + 0.03)) };
    g.partId = PART.NOSE;
  }
  g.part = g.partId === null ? "face" : PART_INFO[g.partId].name;
  h.grab = g;
}

function release(h) {
  if (h.grab) springs.push(h.grab);
  h.grab = null;
}

/** Keep a grab point stuck to the face as the head moves. */
function follow(g) {
  if (!face) return;
  const target = add(A(face.lm[g.anchor]), g.off);
  g.g = [g.g[0] + 0.25 * (target[0] - g.g[0]), g.g[1] + 0.25 * (target[1] - g.g[1])];
}

/** Held pulls follow the fingers; released ones spring back with a wobble. */
function step(dt) {
  const K = +$("rngStiff").value; // spring stiffness
  const zeta = 1 - +$("rngWobble").value; // 1 = no wobble, small = jelly
  const C = 2 * zeta * Math.sqrt(K);
  const fw = face?.width ?? 0.3;

  for (const h of hands.values()) {
    if (!h.grab) continue;
    const g = h.grab;
    follow(g);
    g.d = sub(h.p, g.g);
    const far = len(g.d), limit = stretchLimit(g, fw);
    if (far > limit) release(h); // pulled too far: it slips
  }

  const n = 4, sdt = dt / n;
  for (const s of springs) {
    follow(s);
    for (let k = 0; k < n; k++) {
      s.v = [s.v[0] + (-K * s.d[0] - C * s.v[0]) * sdt, s.v[1] + (-K * s.d[1] - C * s.v[1]) * sdt];
      s.d = [s.d[0] + s.v[0] * sdt, s.d[1] + s.v[1] * sdt];
    }
  }
  springs = springs.filter((s) => len(s.d) > 1e-4 || len(s.v) > 1e-3);
}

/** Held pulls and ones springing back, biggest first. */
function activePulls() {
  const held = [...hands.values()].filter((h) => h.grab).map((h) => h.grab);
  return [...held, ...springs].sort((a, b) => len(b.d) - len(a.d)).slice(0, MAX_PULLS);
}

/**
 * How much skin stretches behind the grab point and bunches up ahead of the
 * fingers, for a patch of size r.
 *  - Behind: up to 1.3 patch sizes, stopping short of a stiff part (unless
 *    that's the part being pulled) and of the edge of the face, so the
 *    outline of the face stays put when you pull inward.
 *  - Ahead: the skin left before the edge of the face, at most one patch size.
 */
function reach(g, r) {
  const L = len(g.d), max = 1.3 * r;
  if (!face?.geom || L < 1e-6) return { back: max, front: r };
  const n = [g.d[0] / L, g.d[1] / L], step = r / 10, margin = 0.05 * face.width;
  const at = (k) => [g.g[0] + n[0] * k * step, g.g[1] + n[1] * k * step];

  let back = max;
  for (let k = 1; k * step <= max + margin; k++) {
    const q = at(-k), part = stiffPartAt(q, face.geom);
    if ((part !== null && part !== g.partId) || !inFace(q, face.geom)) {
      back = Math.max(0.25 * r, k * step - margin);
      break;
    }
  }
  let front = r;
  for (let k = 1; k <= 10; k++)
    if (!inFace(at(k), face.geom)) {
      front = Math.max(0.2 * r, k * step);
      break;
    }
  return { back, front };
}

/**
 * The shape of a nose pull, for the shader, and how far it can go.
 *  - centre, ell: the part of the nose that moves in one piece, as an
 *    ellipse, in coordinates along and across the pull.
 *  - slack: how much skin there is behind the nose to stretch, before the
 *    lips, the edge of the face, or the top of the bridge, where the nose is
 *    fixed. behind: how long that skin is now.
 *  - front: how much skin ahead bunches up against the nose.
 *  - side: how far the move reaches to either side of the nose, measured the
 *    same way.
 *  - clear: how far ahead the nose has before an eye, the top of the bridge
 *    or the edge of the face.
 */
function noseShape(g) {
  const geom = face?.geom, L = len(g.d);
  if (!geom || L < 1e-6) return null;
  const fw = face.width, D = geom.D;
  const ex = [Math.cos(geom.angle), Math.sin(geom.angle)], ey = [-ex[1], ex[0]];
  const n = [g.d[0] / L, g.d[1] / L], m = [-n[1], n[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
  // Pulled down, the nostrils come along; pulled up, they stay behind and stretch.
  const down = dot(n, ey);
  const blk = noseBlock(geom, g.nose.lift, Math.max(0, -down));
  const C = geom.toA(blk.u, blk.v), ru = blk.ru * D, rv = blk.rv * D;
  const nu = dot(n, ex) / ru, nv = dot(n, ey) / rv, mu = dot(m, ex) / ru, mv = dot(m, ey) / rv;
  const ell = [nu * nu + nv * nv, nu * mu + nv * mv, mu * mu + mv * mv];
  // How far the nose's outline is from its middle, along and across the pull.
  const halfLength = 1 / Math.sqrt(ell[0]), halfWidth = 1 / Math.sqrt(ell[2]);

  const other = (q) => {
    const part = stiffPartAt(q, geom);
    return part !== null && part !== PART.NOSE;
  };
  // Distance from the middle of the nose, in direction dir, to the first point that blocks.
  const inc = 0.01 * fw;
  const until = (dir, max, blocks) => {
    for (let k = inc; k < max; k += inc) if (blocks([C[0] + dir[0] * k, C[1] + dir[1] * k])) return k;
    return max;
  };
  // The skin that stretches is held at the lips, the top of the bridge and the
  // edge of the face. An eye does not hold it: the skin under an eye gives, and
  // the eye itself is kept still in the picture anyway.
  const lips = (q) => stiffPartAt(q, geom) === PART.MOUTH;
  const anchored = (q) => lips(q) || !inFace(q, geom) || aboveNose(q, geom);
  const least = 0.03 * fw;
  // The skin right next to the lips is held by them, so it does not count.
  const reach = until([-n[0], -n[1]], halfLength + 0.35 * fw, anchored);
  const held = lips([C[0] - n[0] * reach, C[1] - n[1] * reach]) ? 0.04 * fw : inc;
  const slack = Math.max(least, reach - held - halfLength);
  const side = [[-m[0], -m[1]], m].map((dir) => Math.max(least, until(dir, halfWidth + 0.3 * fw, anchored) - halfWidth));

  // Move the nose forward step by step until its leading edge hits something.
  const edge = [-60, -30, 0, 30, 60].map((deg) => {
    const a = (deg * Math.PI) / 180, e = [n[0] * Math.cos(a) + m[0] * Math.sin(a), n[1] * Math.cos(a) + m[1] * Math.sin(a)];
    const r = 1 / Math.hypot(dot(e, ex) / ru, dot(e, ey) / rv);
    return [C[0] + e[0] * r, C[1] + e[1] * r];
  });
  // The nose stands out from the face, so it can slide over the lips. It
  // stops before an eye, the top of the bridge and the edge of the face.
  const blocks = (q) => (other(q) && !lips(q)) || !inFace(q, geom) || aboveNose(q, geom);
  let clear = 0;
  while (clear < 0.75 * fw && !edge.some((p) => blocks([p[0] + n[0] * (clear + inc), p[1] + n[1] * (clear + inc)]))) clear += inc;
  clear = Math.max(clear, least);

  return {
    centre: C, ell, slack,
    behind: slack + L,
    front: Math.max(L, 0.05 * fw),
    side,
    clear,
  };
}

/** How far a pull can go before the skin slips out of the fingers. */
function stretchLimit(g, fw) {
  const max = +$("rngLimit").value * fw;
  if (g.nose) {
    // Worked out for straight across and straight up or down the face, then
    // blended, so a slanted pull goes about as far as the two it lies between.
    const L = len(g.d), a = face?.geom?.angle;
    if (a === undefined || L < 1e-6) return max;
    const ex = [Math.cos(a), Math.sin(a)], ey = [-ex[1], ex[0]];
    const most = (d) => {
      const ns = noseShape({ ...g, d });
      return Math.min(max, Math.max(0.03 * fw, ns.clear - NOSE.gap * fw), NOSE.stretch * ns.slack, NOSE.lean * Math.min(...ns.side));
    };
    const along = (axis) => {
      const part = (g.d[0] * axis[0] + g.d[1] * axis[1]) / L, way = part < 0 ? -L : L;
      return part / most([axis[0] * way, axis[1] * way]);
    };
    return Math.min(most(g.d), 1 / Math.hypot(along(ex), along(ey)));
  }
  return Math.min(max, MAX_RATIO * reach(g, PATCH * fw).back);
}

function render() {
  const pulls = activePulls();
  const grabAt = new Float32Array(MAX_PULLS * 2), pull = new Float32Array(MAX_PULLS * 2);
  const radius = new Float32Array(MAX_PULLS).fill(1), back = new Float32Array(MAX_PULLS).fill(1);
  const front = new Float32Array(MAX_PULLS).fill(1);
  const isNose = new Float32Array(MAX_PULLS), shape = new Float32Array(MAX_PULLS * 3).fill(1);
  const side = new Float32Array(MAX_PULLS * 2).fill(1);
  const r = PATCH * (face?.width ?? 0.3);
  pulls.forEach((g, i) => {
    pull.set(g.d, i * 2);
    const ns = g.nose && noseShape(g);
    if (ns) {
      isNose[i] = 1;
      grabAt.set(ns.centre, i * 2);
      shape.set(ns.ell, i * 3);
      side.set(ns.side, i * 2);
      back[i] = ns.behind;
      front[i] = ns.front;
      return;
    }
    grabAt.set(g.g, i * 2);
    radius[i] = r;
    ({ back: back[i], front: front[i] } = reach(g, r));
  });
  gl.uniform2fv(uni.uGrab, grabAt);
  gl.uniform2fv(uni.uPull, pull);
  gl.uniform1fv(uni.uRadius, radius);
  gl.uniform1fv(uni.uBack, back);
  gl.uniform1fv(uni.uFront, front);
  gl.uniform1fv(uni.uNose, isNose);
  gl.uniform3fv(uni.uShape, shape);
  gl.uniform2fv(uni.uSide, side);
  const fg = face?.geom, down = fg ? [-Math.sin(fg.angle), Math.cos(fg.angle)] : [0, 1], tip = fg ? fg.toA(0, fg.vNoseTip) : [0, 0];
  gl.uniform3f(uni.uDown, down[0], down[1], tip[0] * down[0] + tip[1] * down[1]);

  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

// For automated testing without a real hand: hold a pull from (gx, gy) to (hx, hy),
// in camera coordinates 0..1, then let go.
window.facePullTest = {
  fakeFace(cx, cy, rx, ry) {
    const lm = Array.from({ length: 478 }, () => ({ x: cx, y: cy }));
    FACE_OVAL.forEach((i, k) => {
      const a = (k / FACE_OVAL.length) * 2 * Math.PI - Math.PI / 2;
      lm[i] = { x: cx + rx * Math.cos(a), y: cy + ry * Math.sin(a) };
    });
    const box = { x0: (cx - rx) * aspect, x1: (cx + rx) * aspect, y0: cy - ry, y1: cy + ry };
    face = { lm, box, width: 2 * rx * aspect };
  },
  hold(gx, gy, hx, hy) {
    const h = { p: A({ x: gx, y: gy }), pinched: true, seen: Infinity, grab: null };
    hands.set("test", h);
    grab(h);
    h.p = A({ x: hx, y: hy });
  },
  letGo() {
    release(hands.get("test"));
    hands.delete("test");
  },
  /** Feed hand landmarks (camera coordinates 0..1) through the real detection path; null goes back to the camera. */
  hands: (list) => (fakeHands = list),
  held: () => [...hands.values()].map((h) => ({ pinched: h.pinched, hold: !!h.hold, part: h.grab?.part ?? null, d: h.grab ? len(h.grab.d) : 0 })),
  faceWidth: () => face?.width,
  face: () => face,
  noseShape: () => [...hands.values()].filter((h) => h.grab?.nose).map((h) => noseShape(h.grab)),
  noseLimit: (dx, dy) => stretchLimit({ nose: { lift: 0 }, d: [dx, dy] }, face.width),
  NOSE,
};

export default {
  id: "pull",
  title: "Face pull",
  intro: "Pinch your cheek or hold your nose in front of the camera and pull: it stretches with your fingers.",
  enter,
  leave,
  frame,
};
