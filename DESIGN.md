---
name: Mirror Lab
description: Webcam instruments for eye tracking, face pull and body-part labelling, read like an eye chart.
colors:
  chart: "#f6f7f4"
  chart-press: "#e4e7e0"
  ink: "#121314"
  ink-soft: "#4b5054"
  ink-faint: "#70756f"
  rule: "#cdd1ca"
  red: "#d4202c"
  green: "#18773f"
  amber: "#9a5600"
  night: "#0c0d0d"
  night-text: "#b9beb6"
  mark-white: "#ffffff"
typography:
  reading:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "48px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.03em"
  reading-wide:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "64px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.03em"
  reading-2:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "26px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.03em"
  reading-3:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.03em"
  reading-4:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "18px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.03em"
  tag:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.04em"
  wordmark:
    fontFamily: "Optician Sans, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1
    letterSpacing: "0.06em"
  title:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "15px"
    fontWeight: 600
    lineHeight: 1.2
  body:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.45
  small:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.25
  button-big:
    fontFamily: "Segoe UI Variable Text, Segoe UI, system-ui, -apple-system, Helvetica Neue, Arial, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.2
rounded:
  swatch: "2px"
  key: "3px"
  control: "4px"
  panel: "6px"
spacing:
  gap: "16px"
  panel-pad: "16px"
  control-gap: "8px"
components:
  panel:
    backgroundColor: "{colors.chart}"
    textColor: "{colors.ink}"
    rounded: "{rounded.panel}"
    padding: "16px"
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.chart}"
    rounded: "{rounded.control}"
    padding: "8px 14px"
    height: "40px"
  button-primary-disabled:
    backgroundColor: "{colors.rule}"
    textColor: "{colors.ink-faint}"
  button-outline:
    backgroundColor: "{colors.chart}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 14px"
    height: "40px"
  button-outline-hover:
    backgroundColor: "{colors.chart-press}"
  tab:
    backgroundColor: "{colors.chart}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 10px"
    height: "38px"
  tab-current:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.chart}"
  tag:
    backgroundColor: "{colors.chart}"
    textColor: "{colors.ink}"
    typography: "{typography.tag}"
    rounded: "{rounded.control}"
    padding: "7px 10px 5px"
---

# Design System: Mirror Lab

## Overview

**Creative North Star: "The Exam Lane"**

Mirror Lab borrows from the optometrist's exam lane: a backlit chart, black optotype letters, the red and green of the duochrome test, and a room that dims when the test starts. The camera is the page. Everything else floats on it as chart-white panels with black ink, so the readings stay legible from across a lit room.

The world lends four things only: type, palette, density and one signature move. Navigation and controls are the platform's ordinary ones: links as tabs, buttons, checkboxes, range sliders.

**Key Characteristics:**

- The camera fills the window; panels sit at the edges so they never cover the face.
- Readings stack from one large line down to small ones, like an eye chart.
- Black on chart white, with red and green carrying meaning only.
- Testing turns the lights down: the camera dims and the panels leave.

## Colors

A black-and-white system with the duochrome pair doing the signalling.

- **Chart** (`chart`, `chart-press`): panel ground, and its hover or pressed step.
- **Ink** (`ink`, `ink-soft`, `ink-faint`): text and primary fills; soft for secondary text, faint for disabled text only.
- **Red** (`red`): the rule under the main reading, the live-camera dot, the gaze dot, the calibration target, errors, focus rings.
- **Green** (`green`): a good reading (position OK, face found, a part in hand).
- **Amber** (`amber`): a warning reading and the camera starting.
- **Night** (`night`, `night-text`): the viewport before the camera is on, and its text.
- **Mark white** (`mark-white`): rings, pointers and targets drawn on the camera, where chart white would look grey.

**The Meaning Rule.** Red, green and amber never decorate. Each appears only where it tells the operator something, and always beside a word that says the same thing.

## Typography

Two voices. Optician Sans (self-hosted, SIL OFL) sets what is read from a distance: the wordmark, the readings, the name tag, the camera-off heading. It is capitals only. The platform sans sets everything operated up close: labels, buttons, status, hints.

**The Ladder Rule.** The most important reading is always the first line. It is the largest type on screen and scales with the dock, from 48 px to 64 px (`reading` to `reading-wide`), with its label underneath and the red rule below it. The lines after it step down 26, 20, 18 px with their labels at the side. A value that is too long shrinks to fit; it never wraps.

Numbers set in the platform sans (frame rate, slider values, shares of the picture) use tabular figures. Optician Sans has one set of figures, so its readings are left-aligned and keep their place as they change.

## Layout

- The stage (camera and drawings) is fixed and full-bleed. Chrome floats above it with a 16 px gap from the window edges (10 px under 800 px).
- Top left: wordmark and instrument tabs. Top right: camera state. Bottom left: the dock, `clamp(336px, 25vw, 460px)` wide, never taller than the window minus the top bar.
- Before the camera is on there is no dock: the open instrument's name and one line about it sit above the "Turn on camera" button.
- The dock folds down to its main reading and label, never to nothing. It starts folded up to 1120 px, and folds itself while test results are on screen, where it also drops its title row so it clears the lowest rings.
- Up to 1120 px the key hints and the version leave, and the privacy note shortens to "On device". Up to 900 px tabs show icons only and the camera state shortens to one word. Up to 800 px the dock spans the bottom and the gap is 10 px. Up to 560 px the frame rate and privacy note leave the chip and tabs are 44 px. Up to 380 px the wordmark stacks on two lines.
- `H` hides all chrome; calibration and testing hide it automatically and leave one line of help (the test note) in the gap between the two lowest rows of targets. With results on screen the note sits beside the folded dock (between the two upper rows of rings on a phone) and carries a "Back to camera" button, so there is a way out without an Esc key.
- Under 10 fps for three seconds the frame rate turns amber and says "slow".

## Elevation & Depth

One lift for every floating panel: `0 12px 32px rgba(0,0,0,.3), 0 2px 6px rgba(0,0,0,.2)`. The name tag uses a smaller version of the same shadow. Nothing inside a panel is raised; panels are flat within.

Marks drawn on the camera (rings, pointers) use a dark underlay or a white outline so they read on any background.

## Shapes

Panels have a 6 px radius, controls 4 px, key hints 3 px, legend swatches 2 px. Pointers, targets and the live dot are circles. Rules are 1 px in `rule`, except the 2 px red rule under the first ladder line.

## Components

- **Reading ladder:** a `dl` of lines; value at the left in Optician Sans, label in 12 px `ink-soft`. The first line has its label underneath and carries the red rule; the others have their label at the right. Values take `ok`, `warn` or `bad` colour states.
- **Tabs:** links with an icon, a label and a key hint. The current one is reversed: `chart` on `ink`.
- **Buttons:** primary is `ink` filled; outline has a 1.5 px `ink` border; quiet is underlined text. 40 px tall.
- **Options:** native checkboxes and range sliders with `accent-color: ink`. Every slider shows its value at the right.
- **Test note:** one line of `night-text` on a `night` plate, shown only while the panels are away.
- **Calibration target:** a white ring with a red dot; a red ring closes in while samples are collected.
- **Name tag:** a chart-white label in Optician Sans that follows the fingertip.
- **Icons:** authored inline SVG, 18 px, 1.8 px round stroke, `currentColor`.

## Do's and Don'ts

- Do keep the face clear: new controls go in the dock, not over the stage.
- Do pair every colour state with a word.
- Do give a new instrument a ladder whose first line is its main reading.
- Don't add colours beyond the duochrome pair and amber.
- Don't set long text in Optician Sans; it is for short readings in capitals.
- Don't use blur, glass or glow on panels.
