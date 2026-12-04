// Landing page: the product panels (real sample data), the "delete the cap line" experiment, list icons.
import { codeLines } from "./site.js";
import { BROKEN, CAP_LINE, DOMAIN, PORT_TS, PRICING_BAS, REQUIREMENTS } from "./sample.js";

const ICONS = {
  ok: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M6 10.2l2.6 2.6L14 7.4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  flag: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M10 5.5v5.5M10 14v.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
};
const fmt = (n) => n.toLocaleString("en-US");
const bar = (title, right = "") => `<div class="window-bar"><span class="dots"><i></i><i></i><i></i></span><span>${title}</span><span class="grow"></span><span>${right}</span></div>`;

const PANELS = {
  summon: () => `
    <div class="window">${bar("Summon", "Pricing.bas")}
      <div class="drop"><b>Pricing.bas is in</b>997 bytes. 2 of 2 procedures can be proven.</div>
      <table class="tbl" aria-label="Coverage report">
        <thead><tr><th scope="col">Procedure</th><th scope="col">Kind</th><th scope="col">Coverage</th></tr></thead>
        <tbody>
          <tr><td class="mono">Pricing.OrderTotal</td><td>Function, 4 inputs</td><td class="ok">Can be proven</td></tr>
          <tr><td class="mono">Pricing.RecalcSheet</td><td>Sub, writes E2</td><td class="ok">Can be proven</td></tr>
        </tbody>
      </table>
      <div class="pane-title" style="padding-top:22px">Proposed contract for OrderTotal: you confirm or edit it</div>
      <table class="tbl" aria-label="Proposed inputs">
        <tbody>${DOMAIN.map(([n, d]) => `<tr><td class="mono">${n}</td><td>${d}</td></tr>`).join("")}</tbody>
      </table>
    </div>`,
  confess: () => `
    <div class="window">${bar("Confess", "6 requirements, each cited")}
      <div class="split">
        <div><div class="pane-title">Pricing.bas, lines 6 to 23</div><div class="code-block" data-confess-code>${codeLines(PRICING_BAS, "vba", 6, 23)}</div></div>
        <div><div class="pane-title">Hover a requirement to see its lines</div>
          <ul class="reqs">${REQUIREMENTS.map((r) => `<li><button type="button" data-req="${r.id}" data-from="${r.from}" data-to="${r.to}"><span class="id">${r.id}</span><span>${r.text}<span class="cite">Pricing:${r.from}${r.to !== r.from ? `-${r.to}` : ""}</span></span></button></li>`).join("")}</ul>
        </div>
      </div>
    </div>`,
  resurrect: () => `
    <div class="window">${bar("Resurrect", "src/OrderTotal.ts")}
      <div class="split">
        <div><div class="pane-title">Each line cites the rule it implements</div><div class="code-block">${codeLines(PORT_TS, "ts")}</div></div>
        <div><div class="pane-title">Repair rounds</div>
          <div class="rounds"><div><span>Round 1</span><span class="ok">1,000 / 1,000</span></div></div>
          <p class="small" style="padding:6px 18px 0;color:var(--win-muted)">When a round misses, the inputs that differ and the rule they break go back to the model, up to five rounds. A miss is never hidden.</p>
        </div>
      </div>
    </div>`,
  prove: () => `
    <div class="window">${bar("Prove", "Equivalent")}
      <div class="meter"><div class="big">${fmt(1000)}<small> / ${fmt(1000)}</small></div><div class="bar"><i style="--p:1"></i></div><div class="small" style="color:var(--win-muted)">runs of the original matched, 0 mismatches</div></div>
      <table class="tbl" aria-label="Input domain of the proof">
        <thead><tr><th scope="col">Input</th><th scope="col">Generated over</th></tr></thead>
        <tbody>${DOMAIN.map(([n, d]) => `<tr><td class="mono">${n}</td><td>${d}</td></tr>`).join("")}
          <tr><td class="mono">edges</td><td>qty 0, 99, 100, 101 and 1,000 are always included</td></tr></tbody>
      </table>
    </div>`,
  contract: () => `
    <div class="window">${bar("Contract", "order-total")}
      <div class="check"><div class="check-head"><svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="7" fill="#c6f36b"/><path d="M4.8 8.2l2.2 2.2 4.2-4.6" fill="none" stroke="#071d16" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>testament-contract passed</div>
        <div class="check-body">1000/1000 recorded inputs match the original<br>4 requirement properties hold on every run</div></div>
      <table class="tbl" aria-label="What the export contains">
        <tbody>
          <tr><td>Download</td><td>order-total.zip, the full repository</td></tr>
          <tr><td>Push</td><td>A new GitHub repository you own, in one commit</td></tr>
          <tr><td>Includes</td><td>The port, the 1,000 runs, the spec for Kiro, the hook and the CI workflow</td></tr>
        </tbody>
      </table>
    </div>`,
};

function initSteps() {
  const tabs = [...document.querySelectorAll("[data-step]")];
  const panel = document.querySelector("[data-panel]");
  if (!tabs.length || !panel) return;
  const show = (tab, focus = false, animate = false) => {
    for (const t of tabs) { const on = t === tab; t.setAttribute("aria-selected", String(on)); t.tabIndex = on ? 0 : -1; }
    panel.setAttribute("aria-labelledby", tab.id);
    // pointer switches get a short entrance; keyboard switches are instant
    panel.innerHTML = `<div class="panel${animate ? " enter" : ""}">${PANELS[tab.dataset.step]()}</div>`;
    if (focus) tab.focus();
    if (tab.dataset.step === "confess") wireConfess(panel);
  };
  tabs.forEach((t, i) => {
    t.addEventListener("click", (e) => show(t, false, e.detail > 0));
    t.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
      if (d) { e.preventDefault(); show(tabs[(i + d + tabs.length) % tabs.length], true); }
    });
  });
  show(tabs[0]);
}

function wireConfess(panel) {
  const code = panel.querySelector("[data-confess-code]");
  const buttons = [...panel.querySelectorAll("[data-req]")];
  const light = (btn) => {
    buttons.forEach((b) => b.classList.toggle("on", b === btn));
    const from = Number(btn.dataset.from), to = Number(btn.dataset.to);
    code.querySelectorAll(".ln").forEach((ln) => { const n = Number(ln.dataset.line); ln.classList.toggle("lit", n >= from && n <= to); });
  };
  buttons.forEach((b) => { b.addEventListener("mouseenter", () => light(b)); b.addEventListener("focus", () => light(b)); b.addEventListener("click", () => light(b)); });
  light(buttons.find((b) => b.dataset.req === "REQ-4") ?? buttons[0]);
}

function initExperiment() {
  const port = document.querySelector("[data-port]");
  const result = document.querySelector("[data-result]");
  const btn = document.querySelector("[data-break]");
  if (!port || !result || !btn) return;
  port.innerHTML = codeLines(PORT_TS, "ts");
  const capLine = port.querySelector(`[data-line="${CAP_LINE}"]`);
  const render = (broken) => {
    capLine.classList.toggle("cut", broken);
    btn.setAttribute("aria-pressed", String(broken));
    btn.textContent = broken ? "Put the line back" : "Delete the cap line";
    const i = BROKEN.input;
    result.innerHTML = broken
      ? `<div class="verdict bad">${BROKEN.differ} of ${fmt(BROKEN.total)} runs now differ</div>
         <p style="color:var(--win-muted)">The check names the rule the change breaks and shows the first input that proves it.</p>
         <dl><div><dt>Breaks</dt><dd class="ok">${BROKEN.requirement}, the 15% discount cap</dd></div>
         <div><dt>Input</dt><dd>qty ${i.qty}, unitPrice ${i.unitPrice}, tier "${i.tier}", region "${i.region}"</dd></div>
         <div><dt>Original VBA</dt><dd>${BROKEN.original}</dd></div>
         <div><dt>Changed port</dt><dd class="bad">${BROKEN.changed}</dd></div></dl>`
      : `<div class="verdict ok">Equivalent</div>
         <p style="color:var(--win-muted)">Every recorded run of the original gives the same answer here, to the cent.</p>
         <dl><div><dt>Runs compared</dt><dd>${fmt(BROKEN.total)}</dd></div><div><dt>Matched</dt><dd class="ok">${fmt(BROKEN.total)}</dd></div>
         <div><dt>Rounding</dt><dd>Banker's, as VBA rounds</dd></div><div><dt>Try it</dt><dd>Delete line ${CAP_LINE}</dd></div></dl>`;
  };
  let broken = false;
  btn.addEventListener("click", () => { broken = !broken; render(broken); });
  render(false);
}

export function initLanding() {
  const full = document.querySelector("[data-vba-full]");
  if (full) full.innerHTML = codeLines(PRICING_BAS, "vba");
  document.querySelectorAll("[data-icons]").forEach((ul) => {
    const icon = ICONS[ul.dataset.icons];
    ul.querySelectorAll("li").forEach((li) => { li.innerHTML = `${icon}<span>${li.innerHTML}</span>`; });
  });
  initSteps();
  initExperiment();
}
