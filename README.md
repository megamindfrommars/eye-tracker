# Mirror Lab

Three webcam instruments in one browser page: eye tracking, a face you can pinch and pull, and a live map of your body parts. The camera starts once and stays on while you switch between them. Video never leaves your computer.

**Live:** https://megamindfrommars.github.io/eye-tracker/

## Run it

Browsers only allow camera access over `https` or `localhost`, so serve the folder locally:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000 in Chrome, Edge or Firefox and click **Turn on camera**.

## Keys

| Key | What it does |
|---|---|
| `1` `2` `3` | Eye tracking, Face pull, Body parts |
| `H` | Hide or show the panels |
| `C` | Calibrate (Eye tracking) |
| `T` | Test accuracy (Eye tracking) |
| `Esc` | Cancel a calibration or test; bring the panels back |

The panels sit at the edges so they stay off your face. The arrow in the panel's corner folds it down to its main reading; in a small window it starts folded.

## Eye tracking

A red dot follows where you look on the screen.

1. Check the eye close-up in the panel: the rings should sit on your irises.
2. Click **Calibrate**. Look at the dot as it moves to 13 positions. Keep your head still. The room dims while it runs.
3. The gaze dot now follows your eyes. **Test accuracy** measures the error and draws it: white rings are where you looked, red dots are where the tracker thought.
4. With **Learn from clicks** on, each mouse click teaches the tracker, since you look at what you click.
5. **Pinch to click** steers a cursor with your index finger; pinch thumb and finger to click a button.
6. **Heatmap** shows where you looked most.

The top reading is the typical error in pixels. Expect 100 to 200 px on a laptop webcam. It improves with even, frontal light, your face filling more of the frame, and a still head. Calibrate again if you move.

## Face pull

Pinch your cheek, chin or nose with thumb and index finger in front of the camera and pull. The skin forms a tent that peaks at your fingertips. Let go and it springs back with a wobble. Pull past the **Stretch limit** and it slips out of your fingers. Both hands work.

The nose works differently, because it is gristle and not loose skin, and too thick to pinch shut. Rest your thumb and index finger on either side of it for a moment and it is held. Pull, and the lower part of the nose (tip, wings and nostrils) moves in one piece with your fingers while the skin around it stretches. It goes about as far as a cheek: furthest downward, where it slides over the mouth (about 3.5 cm at the default stretch limit), about 2.5 cm sideways, and least upward, toward the eyes (a little over 1 cm). Past that it slips out of your fingers. Opening your fingers lets go too.

How: MediaPipe tracks the face and both hands. A pinch grabs the nearest face point, so the grab moves with your head. A WebGL shader stretches the skin behind the grab point toward the fingers while the rest of the face stays attached. Pixels only move along the pull and keep their order, so the image never folds. Only face pixels move, so the background stays still; eyes, nose and lips are stiff and are not dragged by a cheek pull. Your hands are drawn on top, unwarped. Released pulls follow a damped spring.

## Body parts

Every part of you is coloured live: forehead, eyebrows, eyes, nose, left and right cheek, mouth, chin, ears, hair, neck, arms and body, hands, clothes, accessories. Point at a part with your finger to see its name. Click a part in the list to spotlight it.

How: no training needed. The face landmarks give the face outline, lips and eyebrows. Positions are measured in face coordinates (units of the distance between the eyes), so it works at any distance and head tilt. MediaPipe's selfie multiclass segmenter labels hair, face skin, body skin, clothes and accessories. Face skin beside the face outline at ear height is an ear; skin below the chin is the neck. Hands come from the hand tracker.

## Files

| File | What it holds |
|---|---|
| `index.html`, `style.css` | The page and its look |
| `main.js` | The shell: starts the camera, switches instruments, runs the frame loop, handles keys |
| `core.js` | Shared parts: the camera, the MediaPipe models (loaded when first needed), screen and camera coordinates, readings |
| `mode-eye.js` | Eye tracking: calibration, accuracy test, heatmap, click learning, position check |
| `gaze-model.js` | Gaze features, ridge regression with leave-one-point-out cross-validation, One Euro smoothing |
| `hand.js` | Index fingertip pointer and pinch detection |
| `mode-pull.js` | Face pull: grab logic, springs and the WebGL warp shader |
| `mode-parts.js`, `parts.js` | Body parts: labelling rules, colours, legend |
| `fonts/` | Optician Sans (SIL Open Font License), used for the readings |
| `face-pull.html`, `body-parts.html` | Redirects from the old page addresses |
| `PRODUCT.md`, `DESIGN.md` | Who the app is for and how it should look |

To add an instrument, write a module that exports `{ id, title, intro, enter, leave, frame }`, add it to the list in `main.js`, and give it a tab and a panel in `index.html`.

## Ideas to extend

- Scroll the page or click by dwelling (staring at a button for one second)
- Record gaze paths over an image or website to study attention
- A game you steer with your eyes
- Save the calibration in `localStorage`
