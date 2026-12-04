#!/usr/bin/env node
/**
 * record-demo.mjs: human-paced, glitch-free product demo recording with Playwright + FFmpeg.
 *
 *   npm i playwright-core            (uses your installed Edge or Chrome; no browser download)
 *   node scripts/record-demo.mjs flow.json --out demo.mp4 [--channel msedge] [--profile .profile] [--keep-frames]
 *
 * Why it looks smooth: nothing is recorded in real time. Every frame is a deterministic step on our own
 * clock (60 fps): the cursor moves along an eased cubic Bezier curve, scrolling is computed with an
 * ease-in-out curve and applied per frame, typing advances on randomized 45–90 ms keystrokes, and each
 * frame is captured as a still at 1440x900 @2x, then encoded to H.264 with FFmpeg. No dropped frames,
 * no teleporting cursor, no scroll jumps.
 *
 * Flow file: { "url": "...", "steps": [ ... ] } where each step is one of
 *   { "wait": 600 }                                  hold the current frame (reading beat)
 *   { "move": "css selector" | [x, y], "ms": 700 }   Bezier move to the element centre
 *   { "click": "css selector" }                      move + 200 ms hover + click with ripple
 *   { "hover": "css selector", "hold": 800 }         move and stay (triggers :hover / mouseover)
 *   { "type": "css selector", "text": "..." }        click, then type with 45–90 ms per key
 *   { "scroll": "css selector" | 640, "ms": 1200 }   eased scroll of the page (or { "in": "selector" } container)
 *   { "goto": "url" }                                navigate (not recorded until load + 500 ms)
 *   { "waitFor": "css selector", "timeout": 60000 }  wait in real time (not recorded)
 *   { "shot": "name" }                               also save a full-resolution still as name.png
 */
import { createRequire } from "node:module";
import { mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";

const require = createRequire(join(process.cwd(), "noop.js"));
const { chromium } = require("playwright-core");

const args = process.argv.slice(2);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : d; };
const flowPath = args.find((a) => a.endsWith(".json"));
if (!flowPath) { console.error("usage: node record-demo.mjs flow.json --out demo.mp4"); process.exit(2); }
const flow = JSON.parse(readFileSync(flowPath, "utf8"));
const OUT = resolve(opt("out", "demo.mp4"));
const FPS = 60, W = 1440, H = 900, SCALE = 2;
const frames = resolve(opt("frames", OUT.replace(/\.mp4$/, "") + "-frames"));
rmSync(frames, { recursive: true, force: true }); mkdirSync(frames, { recursive: true });

// ---------- easing and paths ----------
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const rand = (a, b) => a + Math.random() * (b - a);
function bezier(p0, p3) {
  const dx = p3[0] - p0[0], dy = p3[1] - p0[1], dist = Math.hypot(dx, dy) || 1;
  const nx = -dy / dist, ny = dx / dist, bend = rand(-0.18, 0.18) * dist; // a gentle, human arc
  const p1 = [p0[0] + dx * 0.3 + nx * bend, p0[1] + dy * 0.3 + ny * bend];
  const p2 = [p0[0] + dx * 0.75 + nx * bend * 0.5, p0[1] + dy * 0.75 + ny * bend * 0.5];
  return (t) => {
    const u = 1 - t;
    return [u ** 3 * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t ** 3 * p3[0],
            u ** 3 * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t ** 3 * p3[1]];
  };
}

// ---------- the in-page cursor overlay (frame-driven, no CSS animations) ----------
const OVERLAY = () => {
  if (window.__demo) return;
  // Styles go on the elements (CSSOM), not in a <style> tag, so a strict CSP (style-src 'self') can't block them.
  const cur = document.createElement("div"); cur.id = "__cur";
  Object.assign(cur.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483647", pointerEvents: "none", width: "30px", height: "30px",
    transform: "translate(-100px,-100px)", filter: "drop-shadow(0 2px 4px rgba(0,0,0,.35))" });
  cur.innerHTML = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2l15 9.5-6.6 1.4L9.6 20z" fill="#fff" stroke="#071d16" stroke-width="1.6" stroke-linejoin="round"/></svg>';
  const rip = document.createElement("div"); rip.id = "__rip";
  Object.assign(rip.style, { position: "fixed", left: "0", top: "0", zIndex: "2147483646", pointerEvents: "none", width: "44px", height: "44px",
    margin: "-22px 0 0 -22px", borderRadius: "50%", border: "3px solid rgba(198,243,107,.95)", opacity: "0" });
  const mount = () => document.documentElement.append(rip, cur);
  if (document.documentElement) mount(); else document.addEventListener("DOMContentLoaded", mount);
  window.__demo = {
    cursor(x, y, press) { cur.style.transform = `translate(${x - 4}px,${y - 2}px) scale(${press ? 0.88 : 1})`; },
    ripple(x, y, t) { // t in 0..1, or <0 to hide
      if (t < 0) { rip.style.opacity = 0; return; }
      rip.style.left = x + "px"; rip.style.top = y + "px";
      rip.style.transform = `scale(${0.4 + t * 1.4})`; rip.style.opacity = String(1 - t);
    },
  };
};

// ---------- run ----------
const ctx = await chromium.launchPersistentContext(resolve(opt("profile", ".profile")), {
  channel: opt("channel", "msedge"), headless: !args.includes("--headed"),
  viewport: { width: W, height: H }, deviceScaleFactor: SCALE, reducedMotion: "no-preference",
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
await page.addInitScript(OVERLAY);
let n = 0, pos = [W * 0.62, H * 0.58], pressed = false;

async function frame() {
  await page.evaluate(([x, y, p]) => { window.__demo?.cursor(x, y, p); }, [pos[0], pos[1], pressed]);
  await page.screenshot({ path: join(frames, String(++n).padStart(6, "0") + ".jpg"), type: "jpeg", quality: 93 });
}
const hold = async (ms) => { for (let i = 0, k = Math.round((ms / 1000) * FPS); i < k; i++) await frame(); };
async function centre(target) {
  if (Array.isArray(target)) return target;
  const box = await page.locator(target).first().boundingBox();
  if (!box) throw new Error(`not visible: ${target}`);
  return [box.x + box.width / 2, box.y + box.height / 2];
}
async function moveTo(target, ms) {
  const to = await centre(target), path = bezier(pos, to);
  const dist = Math.hypot(to[0] - pos[0], to[1] - pos[1]);
  const k = Math.max(8, Math.round(((ms ?? Math.min(900, 280 + dist * 0.55)) / 1000) * FPS));
  for (let i = 1; i <= k; i++) {
    pos = path(easeInOut(i / k));
    await page.mouse.move(pos[0], pos[1]); // real events, so :hover and mouseover react
    await frame();
  }
}
async function click(target) {
  await moveTo(target);
  await hold(200); // hover beat before clicking
  pressed = true; await page.mouse.down(); await frame(); await frame();
  await page.mouse.up(); pressed = false;
  for (let i = 0; i <= 18; i++) { await page.evaluate(([x, y, t]) => window.__demo?.ripple(x, y, t), [pos[0], pos[1], i / 18]); await frame(); }
  await page.evaluate(() => window.__demo?.ripple(0, 0, -1));
}
async function type(target, text) {
  await click(target);
  for (const ch of text) { await page.keyboard.type(ch); await hold(rand(45, 90)); }
}
async function scroll(step) {
  const sel = step.in ?? null;
  const from = await page.evaluate((s) => (s ? document.querySelector(s).scrollTop : window.scrollY), sel);
  const to = typeof step.scroll === "number" ? step.scroll
    : await page.evaluate(([s, t]) => { const el = document.querySelector(t); const r = el.getBoundingClientRect();
        const base = s ? document.querySelector(s).scrollTop : window.scrollY; return Math.max(0, base + r.top - 96); }, [sel, step.scroll]);
  const k = Math.max(10, Math.round(((step.ms ?? 1100) / 1000) * FPS));
  for (let i = 1; i <= k; i++) {
    const y = from + (to - from) * easeInOut(i / k); // computed, applied instantly: no native smooth-scroll jank
    await page.evaluate(([s, v]) => { if (s) document.querySelector(s).scrollTop = v; else window.scrollTo(0, v); }, [sel, y]);
    await frame();
  }
}

await page.goto(flow.url, { waitUntil: "networkidle" }); await page.waitForTimeout(500);
for (const s of flow.steps) {
  if (s.goto) { await page.goto(s.goto, { waitUntil: "networkidle" }); await page.waitForTimeout(500); }
  else if (s.waitFor) await page.locator(s.waitFor).first().waitFor({ timeout: s.timeout ?? 60000 });
  else if (s.wait) await hold(s.wait);
  else if (s.click) await click(s.click);
  else if (s.hover) { await moveTo(s.hover, s.ms); await hold(s.hold ?? 600); }
  else if (s.move) await moveTo(s.move, s.ms);
  else if (s.type) await type(s.type, s.text);
  else if (s.scroll !== undefined) await scroll(s);
  if (s.shot) await page.screenshot({ path: join(frames, "..", `${s.shot}.png`) });
}
await ctx.close();

execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(frames, "%06d.jpg"),
  "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", OUT], { stdio: "inherit" });
if (!args.includes("--keep-frames")) rmSync(frames, { recursive: true, force: true });
console.log(`wrote ${OUT}: ${n} frames, ${(n / FPS).toFixed(1)} s at ${FPS} fps, ${W * SCALE}x${H * SCALE}`);
if (!existsSync(OUT)) process.exit(1);
