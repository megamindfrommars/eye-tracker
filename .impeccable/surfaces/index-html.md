---
version: 1
slug: "index-html"
primary_target: "index.html"
related_targets: ["face-pull.html","body-parts.html"]
---

Scope: the whole Mirror Lab app shell (index.html) and its three instruments: Eye tracking, Face pull, Body parts. Visitor mode: Operate.

Audience and job: a researcher or clinician runs a live demo for someone sitting in front of the webcam, often on a big screen in a lit lab or clinic. They switch instruments, calibrate, read the numbers out loud. Constraints: static ES modules, no build, GitHub Pages; the camera starts once and stays on across instruments; controls never cover the face.

## Direction contract

THESIS: The readings are an eye chart: every instrument's numbers stack from one large line down to small ones, set in optotype letters, so the person across the room can read the main one. Refuses the category default of a dark glass sidebar with neon accents over the video.

OWN-WORLD: Backlit-chart white panels (#f6f7f4) with optotype-black ink (#121314); Optician Sans for the wordmark and readings, the platform sans for everything else; the duochrome pair, red #d4202c and green #18773f, plus amber #9a5600 as the third and last signal colour: red marks the primary line, the live camera and the target, green marks a good reading, amber marks a warning reading, the camera starting and a slow frame rate. Active tab is reversed, white on black. Testing turns the lights down: the camera dims to near black.

STORY: The visitor sees their own face full screen, picks an instrument from three tabs, reads the main number from across the room, and trusts that the video stays on the device.

FIRST VIEWPORT: Full-bleed mirrored camera. Top left: wordmark and three tabs. Top right: camera state, frame rate, on-device note, the build's version label, hide button. The version label is there for the owner, who reloads the hosted page after each push and reads it to confirm the new build arrived; it shows only above 1120 px. Bottom left: the dock with one status line (what to do next), then the reading ladder, then the instrument's actions and options; folded, it keeps the main reading. The status line comes first because the ladder is empty until the instruction has been followed. Before the camera starts: a dark viewport with the open instrument's name, one line about it, and "Turn on camera" centred; no dock.

FORM: Optometry exam lane, candidate 7 of 7 (degraded roll, no challengers). seed:5ac5d41a24376a7c

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

Unresolved: the direction came from a degraded roll (one candidate, no challengers) and the decision round was skipped because the user asked to continue without more questions, so the direction itself was never put to the user as a choice.
