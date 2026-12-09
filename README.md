# Eye Tracker

A webcam eye tracker that runs in the browser. A red dot follows where you look on the screen.

## Run it

Browsers only allow camera access over `https` or `localhost`, so serve the folder locally:

```bash
cd eye-tracker
python3 -m http.server 8000
```

Then open http://localhost:8000 in Chrome, Edge or Firefox.

1. Click **Start camera** and allow access.
2. Click **Calibrate**. Look at the yellow dot as it moves to 10 positions. Keep your head still.
3. The red gaze dot now follows your eyes. Click **Test accuracy** to measure the error.
4. Turn on **Draw heatmap** to see where you looked most.

## How it works

| Step | File | What happens |
|---|---|---|
| Face and iris detection | `app.js` | MediaPipe Face Landmarker finds 478 face points, including both irises. Video stays on your machine. |
| Features | `gaze-model.js` → `extractFeatures` | For each eye: iris position between the eye corners and lids, plus head rotation and position. |
| Calibration | `gaze-model.js` → `GazeModel` | Ridge regression learns the mapping from features to screen pixels, using samples taken while you look at known points. |
| Smoothing | `gaze-model.js` → `GazeSmoother` | Small jitter is smoothed; big jumps (saccades) pass through fast. |
| Blinks | `eyeGeometry().ear` | The eye aspect ratio drops when the eye closes. Blink frames are skipped. |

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
