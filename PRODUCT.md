# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Researchers and clinicians demonstrating what face, eye, hand and body tracking can measure from an ordinary webcam. They show it to colleagues or patients, usually live on a laptop or a shared screen, with one person sitting in front of the camera.

## Product Purpose

Mirror Lab is a browser app that turns a webcam into a set of live tracking instruments. It exists so that someone can open a link, turn on the camera, and immediately show what tracking sees: where you look, which part of your face or body each pixel belongs to, and how a face deforms. Success is a demo that is understood at a glance and trusted, with clear readouts of what is being measured and how well.

## Positioning

Runs entirely in the browser with no install and no account: camera video is processed on the device and never uploaded. Several instruments share one camera session, so a demo moves from eye tracking to body-part labelling to face deformation without restarting.

## Operating Context

- Used live, in front of an audience, on a laptop webcam or an external camera; lighting and distance vary.
- The person on camera is often not the person driving the app.
- Eye tracking needs a calibration step (follow a dot) before it is useful; accuracy is shown in pixels after a test.
- Sessions are short and exploratory; nothing is saved.

## Capabilities and Constraints

- Three modes:
  - **Eye Tracker**: iris tracking, 13-point calibration, gaze dot, heatmap, accuracy test with on-screen target vs prediction, click-to-learn, blink count, position check, optional hand cursor with pinch-to-click.
  - **Face Pull**: pinch your face with thumb and index finger and stretch the skin; eyes, lips and nose stay stiff; adjustable stiffness and wobble.
  - **Body Parts**: live colour labels for forehead, eyebrows, eyes, nose, cheeks, mouth, chin, ears, hair, neck, body, hands, clothes and accessories; names the part under the fingertip or mouse.
- MediaPipe Face Landmarker, Hand Landmarker and the selfie multiclass Image Segmenter, loaded from jsDelivr and Google storage.
- Camera access requires https or localhost.
- Performance depends on the machine; several models at once can drop the frame rate.
- Static HTML, CSS and JavaScript ES modules with no build step, hosted on GitHub Pages (https://megamindfrommars.github.io/eye-tracker/).

## Brand Commitments

- Name: **Mirror Lab**.
- Tone: a precise instrument. Calm, exact, measured readouts; not a toy.

## Evidence on Hand

No testimonials, studies, customers or accuracy benchmarks exist. Do not invent any. Accuracy figures shown in the app are measured live per session.

## Product Principles

1. Show what is being measured. Every mode states what it tracks and how well, in plain language and numbers.
2. The person on camera comes first. Controls never cover the face; the camera image is the main surface.
3. Private by construction. Video stays on the device, and the app says so.
4. One session, many instruments. Switching modes never restarts the camera or loses calibration.
5. Honest limits. Low frame rate, poor lighting or a lost face are reported, not hidden.

## Accessibility & Inclusion

Used on shared screens and in front of patients: text and readouts must be legible at a distance, with strong contrast. Controls must work with keyboard and mouse. Motion should respect reduced-motion preferences.
