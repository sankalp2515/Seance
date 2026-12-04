// The hero: the candle (cursor light over the macro's own code), the edge-to-edge wordmark,
// and the living moment (1,000 recorded runs stream into the dial and it locks).
import { PRICING_BAS } from "./sample.js";

export function initHero() {
  const root = document.documentElement;
  const hero = document.querySelector("[data-hero]");
  if (!hero) return;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const inst = hero.querySelector("[data-instrument]");

  // the macro's code behind the scene (the real sample file)
  const text = (PRICING_BAS + "\n").repeat(3);
  hero.querySelectorAll("[data-code]").forEach((el) => { el.textContent = text; });

  // ---------- the candle ----------
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)").matches;
  let tx = 0, ty = 0, cx = 0, cy = 0, raf = 0;
  const rest = () => {
    const r = hero.getBoundingClientRect(), d = inst.getBoundingClientRect();
    return { x: d.left - r.left + d.width / 2, y: d.top - r.top + d.height / 2 };
  };
  // only the two lit layers read the light position, so only they get restyled each frame
  const lit = [...hero.querySelectorAll(".code.lit, .pool")];
  const set = (x, y) => { for (const el of lit) { el.style.setProperty("--x", `${x}px`); el.style.setProperty("--y", `${y}px`); } };
  const p0 = rest(); tx = cx = p0.x; ty = cy = p0.y; set(cx, cy);
  const follow = () => {
    // the flame lags a little behind the hand
    cx += (tx - cx) * 0.18; cy += (ty - cy) * 0.18; set(cx, cy);
    raf = Math.abs(tx - cx) + Math.abs(ty - cy) > 0.5 ? requestAnimationFrame(follow) : 0;
  };
  if (!reduce && finePointer) {
    hero.addEventListener("pointermove", (e) => {
      const r = hero.getBoundingClientRect(); tx = e.clientX - r.left; ty = e.clientY - r.top;
      if (!raf) raf = requestAnimationFrame(follow);
    });
    hero.addEventListener("pointerleave", () => { const p = rest(); tx = p.x; ty = p.y; if (!raf) raf = requestAnimationFrame(follow); });
  } else {
    for (const el of hero.querySelectorAll(".code.lit, .pool")) el.style.setProperty("--r", "320px");
  }
  addEventListener("resize", () => { if (!finePointer || reduce) { const p = rest(); set(p.x, p.y); } });

  // ---------- dial ticks ----------
  const ticks = hero.querySelector("[data-ticks]"), ns = "http://www.w3.org/2000/svg";
  for (let i = 0; i < 60; i++) {
    const major = i % 5 === 0, a = (i / 60) * Math.PI * 2, r1 = major ? 161 : 164, r2 = 168;
    const l = document.createElementNS(ns, "line");
    l.setAttribute("x1", 200 + r1 * Math.sin(a)); l.setAttribute("y1", 200 - r1 * Math.cos(a));
    l.setAttribute("x2", 200 + r2 * Math.sin(a)); l.setAttribute("y2", 200 - r2 * Math.cos(a));
    l.setAttribute("stroke", major ? "#8db8a6" : "#2e5c4b"); l.setAttribute("stroke-width", major ? 2 : 1.2);
    ticks.appendChild(l);
  }

  // ---------- wordmark, edge to edge at exactly the content width ----------
  // ...but never touching the buttons: on wide, short screens it would grow up into them.
  // First it shrinks (to 80% at most), then the hero grows to keep a clear gap.
  const word = hero.querySelector(".wordmark");
  const stage = hero.querySelector(".stage");
  const actions = hero.querySelector(".actions");
  const GAP = 32;
  const measure = document.createElement("canvas").getContext("2d");
  const capTop = () => {
    const cs = getComputedStyle(word);
    measure.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const m = measure.measureText(word.textContent);
    const range = document.createRange(); range.selectNodeContents(word);
    return { top: range.getBoundingClientRect().top + (m.fontBoundingBoxAscent - m.actualBoundingBoxAscent), cap: m.actualBoundingBoxAscent };
  };
  const fitWord = () => {
    hero.style.minHeight = "";
    const pad = parseFloat(getComputedStyle(stage).paddingLeft) || 24;
    const target = Math.min(hero.clientWidth, 1360) - pad * 2;
    word.style.fontSize = "100px";
    const range = document.createRange(); range.selectNodeContents(word);
    const w = range.getBoundingClientRect().width;
    if (!(w > 0)) return;
    const full = (100 * target) / w;
    word.style.fontSize = `${full.toFixed(1)}px`;
    if (!actions || innerWidth <= 900) return; // phones stack the dial over the word by design
    let { top, cap } = capTop();
    const overlap = actions.getBoundingClientRect().bottom + GAP - top;
    if (overlap <= 0 || !(cap > 0)) return;
    const k = Math.max(0.8, 1 - overlap / cap);
    word.style.fontSize = `${(full * k).toFixed(1)}px`;
    ({ top } = capTop());
    const still = actions.getBoundingClientRect().bottom + GAP - top;
    if (still > 0) hero.style.minHeight = `${Math.ceil(hero.offsetHeight + still)}px`;
  };
  addEventListener("resize", fitWord);

  // ---------- the living moment ----------
  const arc = hero.querySelector("[data-arc]"), needle = hero.querySelector("[data-needle]");
  const countEl = hero.querySelector("[data-count]"), stateEl = hero.querySelector("[data-state]");
  const canvas = hero.querySelector("canvas.stream"), ctx = canvas.getContext("2d");
  const C = 942.48, N = 1000, EMIT = 2600, FLIGHT = 900;
  let dots = [], start = 0, arrived = 0, running = false, dpr = 1;

  const size = () => {
    dpr = Math.min(devicePixelRatio || 1, 2);
    const r = hero.getBoundingClientRect();
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
  };
  size(); addEventListener("resize", size);

  const show = (n) => {
    const f = n / N;
    arc.setAttribute("stroke-dashoffset", (C * (1 - f)).toFixed(2));
    needle.setAttribute("transform", `rotate(${(f * 360).toFixed(2)} 200 200)`);
    countEl.textContent = n.toLocaleString("en-US");
  };
  const easeOut = (t) => 1 - Math.pow(1 - t, 3);
  const lock = () => { inst.classList.add("locked"); stateEl.textContent = "Matched. The port behaves like the original."; };

  function play() {
    inst.classList.remove("locked");
    stateEl.textContent = "Recording the original";
    if (reduce) { show(N); lock(); return; }
    const hr = hero.getBoundingClientRect(), d = inst.getBoundingClientRect();
    const ox = d.left - hr.left + d.width / 2, oy = d.top - hr.top + d.height / 2, R = d.width * 0.375;
    dots = [];
    for (let k = 0; k < N; k++) {
      // half the runs come from the original (left), half from the port (right)
      const fromLeft = k % 2 === 0, ang = (k / N) * Math.PI * 2 - Math.PI / 2;
      const sx = fromLeft ? -40 - Math.random() * 120 : hr.width + 40 + Math.random() * 120;
      const sy = oy + (Math.random() - 0.5) * hr.height * 0.9;
      dots.push({
        t0: (k / N) * EMIT * (0.6 + 0.4 * (k / N)), sx, sy,
        mx: (sx + ox) / 2 + (Math.random() - 0.5) * 160, my: sy + (oy - sy) * 0.2 - 120 * Math.random(),
        ex: ox + R * Math.cos(ang), ey: oy + R * Math.sin(ang), left: fromLeft, done: false,
      });
    }
    arrived = 0; show(0); start = performance.now();
    if (!running) { running = true; requestAnimationFrame(frame); }
  }

  function frame(now) {
    const t = now - start;
    let live = 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const light = root.dataset.theme !== "dark";
    for (const p of dots) {
      const u = (t - p.t0) / FLIGHT;
      if (u < 0) { live++; continue; }
      if (u >= 1) { if (!p.done) { p.done = true; arrived++; } continue; }
      live++;
      const e = easeOut(u), a = 1 - e;
      const x = a * a * p.sx + 2 * a * e * p.mx + e * e * p.ex, y = a * a * p.sy + 2 * a * e * p.my + e * e * p.ey;
      ctx.globalAlpha = 0.25 + 0.75 * e;
      ctx.fillStyle = p.left ? (light ? "#2e7d5b" : "#8db8a6") : (light ? "#1f7a55" : "#c6f36b");
      ctx.beginPath(); ctx.arc(x, y, 1.6 + e * 0.6, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    show(Math.min(arrived, N));
    if (arrived > 0 && stateEl.textContent === "Recording the original") stateEl.textContent = "Comparing with the port";
    if (live > 0) requestAnimationFrame(frame);
    else { running = false; ctx.clearRect(0, 0, canvas.width, canvas.height); show(N); lock(); }
  }

  document.querySelectorAll("[data-replay]").forEach((b) => b.addEventListener("click", () => {
    inst.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    play();
  }));

  fitWord();
  (document.fonts?.ready ?? Promise.resolve()).then(() => {
    fitWord();
    // plays once, when the instrument is really on screen (below the fold on phones)
    if (!("IntersectionObserver" in window)) { setTimeout(play, 350); return; }
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) { io.disconnect(); setTimeout(play, 250); }
    }, { threshold: 0.6 });
    io.observe(inst);
  });
}
