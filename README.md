# Eye Tracker

A webcam eye and hand tracker that runs in the browser. A red dot follows where you look on the screen. A blue dot follows your index finger; pinch thumb and finger together to click.

**Live:** https://megamindfrommars.github.io/eye-tracker/

## Run it

Browsers only allow camera access over `https` or `localhost`, so serve the folder locally:

```bash
cd eye-tracker
python3 -m http.server 8000
```

Then open http://localhost:8000 in Chrome, Edge or Firefox.

1. Click **Start camera** and allow access.
2. Check the eye close-up under the camera: the green circles should sit on your irises.
3. Click **Calibrate**. Look at the yellow dot as it moves to 13 positions. Keep your head still.
4. The red gaze dot now follows your eyes. Click **Test accuracy** to measure the error. The result is drawn on screen: yellow = where you looked, red = where the tracker thought.
5. Click things while looking at the mouse pointer: each click teaches the tracker (**Learn from my clicks**).
6. Turn on **Hand tracking** to steer a cursor with your finger and pinch to click.
7. Turn on **Draw heatmap** to see where you looked most.

## Face Pull

Open `face-pull.html` (or the link in the eye tracker panel). Pinch your cheek, chin or nose with thumb and index finger in front of the camera and pull: the skin forms a tent that peaks at your fingertips. Let go and it springs back with a wobble. Pull past the **Stretch limit** (a quarter of your face width by default, less next to an eye, the nose or the lips) and it slips out of your fingers. Both hands work. **Stiffness** and **Wobble** change how the skin behaves; **H** hides the panel.

How: MediaPipe tracks the face and both hands. A pinch grabs the nearest face point, so the grab moves with your head, and the panel names the part you're pulling. A WebGL shader stretches the skin like a rubber tent: the skin behind the grab point stretches toward the fingers while the rest of the face stays attached. Pixels only move along the pull and keep their order, so the image never folds. Only face pixels move (the face outline is a mask), so the background stays still; your hands are drawn on top unwarped. Released pulls follow a damped spring.

## Body Parts

Open `body-parts.html`. Every part of you is coloured live: forehead, eyebrows, eyes, nose, left and right cheek, mouth, chin, left and right ear, hair, neck, arms and body, hands, clothes, glasses. Point at a part with your finger (or hover with the mouse) to see its name. Click a part in the list to spotlight it.

How (`parts.js`): no training needed. The face landmarks give the face outline, lips and eyebrows; positions are measured in face coordinates (units of the distance between the eyes) to place the eyes, nose, forehead, chin and cheeks, so it works at any distance and head tilt. MediaPipe's selfie multiclass segmenter labels hair, face skin, body skin, clothes and accessories; face skin beside the face outline at ear height is an ear, skin below the chin is the neck. Hands come from the hand tracker.

## How it works

| Step | File | What happens |
|---|---|---|
| Face and iris detection | `app.js` | MediaPipe Face Landmarker finds 478 face points, including both irises. Video stays on your machine. |
| Features | `gaze-model.js` → `extractFeatures` | For each eye: iris position (average of 5 iris points) relative to the eye corners and upper lid, MediaPipe's eye-direction scores, plus head rotation, position and distance. |
| Calibration | `gaze-model.js` → `GazeModel` | Ridge regression maps features to screen pixels. Its strength is picked by leave-one-point-out cross-validation. The first part of each target and outlier frames are dropped. |
| Click learning | `app.js` → `learnFromClick` | A mouse click is assumed to be where you were looking; it is added as a new calibration point. |
| Smoothing | `gaze-model.js` → `GazeSmoother` | One Euro filter: steady gaze is smoothed hard, fast eye jumps pass through without lag. |
| Blinks | `blink` | MediaPipe's blink scores. Blink frames are skipped (looking down is not mistaken for a blink). |
| Position check | `app.js` → `showPosition` | Warns if you are too far, too close, off-centre, or moved since calibrating. |
| Hand tracking | `hand.js` | MediaPipe Hand Landmarker; the index fingertip steers a cursor, thumb-index pinch clicks. |

## Accuracy

Expect around 100–200 px of error on a laptop webcam. Accuracy improves with:

- Even, frontal lighting (no bright window behind you)
- Your face filling more of the frame
- Keeping your head still after calibrating (re-calibrate if you move)

## Ideas to extend

- Scroll the page or click by dwelling (staring at a button for one second)
- Record gaze paths over an image or website to study attention
- A game you steer with your eyes
- Save the calibration in `localStorage`
