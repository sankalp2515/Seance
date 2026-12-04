---
name: human-demo
description: Record a smooth, human-paced product walkthrough of a web app (no teleporting cursor, no scroll jank) with Playwright + FFmpeg at 1440x900 @2x, 60 fps. Use when asked to record a product demo, a walkthrough clip, or screen footage for a demo video.
---

# Human-paced product demo recording

Standard browser automation looks robotic: the cursor teleports, text appears at machine speed and
native scrolling jumps. This skill records **frame by frame on its own clock**, so every frame is planned:

- **Cursor:** an injected overlay cursor with click ripples, moved along an eased cubic Bezier curve with a slight natural arc; a **200 ms hover** before every click; real mouse events, so hover states react.
- **Typing:** real key events with randomized **45–90 ms** per keystroke.
- **Scrolling:** never `scrollIntoView` or native smooth scroll. Positions come from an ease-in-out curve and are applied per frame: zero scroll glitches.
- **Capture:** 1440x900 viewport at deviceScaleFactor 2 (2880x1800 frames), **60 fps**, encoded with FFmpeg (H.264, CRF 16, yuv420p, faststart).

## Steps

1. **Map the flow first.** Open the app, list the 2–3 moves that show the product's value, and note a stable CSS selector for every element you will touch. Prefer `data-*` attributes.
2. **Prepare real data** so nothing waits on the network during recording (e.g. run the sample project to completion in the same browser profile first). Recording never waits on spinners: use `waitFor` steps, which are not recorded.
3. **Write a flow file** (`flow.json`):

```json
{ "url": "https://example.app/app/#/p/123/confess",
  "steps": [
    { "wait": 700 },
    { "hover": ".req:nth-child(4)", "hold": 1200 },
    { "scroll": ".req:nth-child(9)", "in": ".req-list", "ms": 1200 },
    { "click": "[data-tab=prove]" },
    { "waitFor": ".v-word" },
    { "wait": 1500, "shot": "verdict" }
  ] }
```

4. **Record:** `npm i playwright-core` once, then
   `node scripts/record-demo.mjs flow.json --out demo.mp4 --channel msedge --profile .profile`
   (`--channel chrome` for Chrome, `--headed` to watch, `--keep-frames` to keep the JPEG frames).
5. **Pace it like a person:** 400–800 ms reading beats after each page change (`wait`), 1–2 s holds on the result you want the viewer to see. Cut, don't wait: anything slow happens in `waitFor`.
6. **Edit** the clip into the story (e.g. in Remotion): punch-in zooms on the active area, captions, sound. Keep a visual change every 4–6 s.

## Checks before you ship the clip
- Play it at full screen and on a phone: text readable, cursor never jumps, no half-rendered frames.
- No personal data, tokens or real customer names on screen.
