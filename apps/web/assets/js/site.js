// Shared by the site and the app: theme toggle, sticky-nav border, mobile menu.
// The theme itself is set before paint by the inline script in each page's <head> (light by default).
export function initChrome() {
  const root = document.documentElement;
  for (const btn of document.querySelectorAll("[data-theme-toggle]")) {
    const label = () => btn.setAttribute("aria-label", root.dataset.theme === "dark" ? "Switch to light theme" : "Switch to dark theme");
    label();
    btn.addEventListener("click", () => {
      root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
      try { localStorage.setItem("testament-theme", root.dataset.theme); } catch { /* private mode */ }
      label();
      root.dispatchEvent(new CustomEvent("themechange"));
    });
  }

  const bar = document.querySelector(".nav-bar");
  if (bar) {
    const onScroll = () => bar.classList.toggle("scrolled", scrollY > 8);
    onScroll();
    addEventListener("scroll", onScroll, { passive: true });
  }

  const menu = document.querySelector("[data-menu]");
  const links = document.querySelector(".nav-links");
  if (menu && links) {
    menu.addEventListener("click", () => {
      const open = links.classList.toggle("open");
      menu.setAttribute("aria-expanded", String(open));
    });
    links.addEventListener("click", (e) => {
      if (e.target.closest("a")) { links.classList.remove("open"); menu.setAttribute("aria-expanded", "false"); }
    });
  }
}

/** The brand mark: the match ring with its tick at twelve. */
export const MARK = `<svg viewBox="0 0 26 26" aria-hidden="true"><circle cx="13" cy="13" r="11" fill="none" stroke="currentColor" stroke-width="2.2" opacity="0.35"/><circle cx="13" cy="13" r="11" fill="none" stroke="var(--accent)" stroke-width="2.2" stroke-dasharray="52 69.1" transform="rotate(-90 13 13)" stroke-linecap="round"/><line x1="13" y1="1" x2="13" y2="6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`;

/** Minimal VBA / TypeScript highlighting for the product windows (escapes first). */
export function highlight(line, lang) {
  let s = line.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const comment = lang === "vba" ? /('.*)$/ : /(\/\/.*)$/;
  let tail = "";
  const m = s.match(comment);
  if (m && !/"[^"]*$/.test(s.slice(0, m.index))) { tail = `<span class="tok-c">${m[1]}</span>`; s = s.slice(0, m.index); }
  s = s.replace(/("[^"]*")/g, '<span class="tok-s">$1</span>');
  const kw = lang === "vba"
    ? /\b(Attribute|Option|Explicit|Function|End|Sub|Dim|As|Double|Long|String|Select|Case|Else|If|Then|Set|Round|Public|Private)\b/g
    : /\b(import|from|export|function|let|const|number|string|switch|case|break|default|if|return)\b/g;
  s = s.replace(kw, '<span class="tok-k">$1</span>');
  s = s.replace(/(?<![\w">])(\d+(?:\.\d+)?)(?![\w"])/g, '<span class="tok-n">$1</span>');
  return s + tail;
}

/** Render source as numbered lines: <div class="ln" data-line="n"><span>n</span><span>…</span></div>. */
export function codeLines(source, lang, from = 1, to = Infinity) {
  const lines = source.replace(/\r/g, "").split("\n");
  if (lines.at(-1) === "") lines.pop();
  return lines
    .map((text, i) => ({ n: i + 1, text }))
    .filter(({ n }) => n >= from && n <= to)
    .map(({ n, text }) => `<div class="ln" data-line="${n}"><span>${n}</span><span>${highlight(text, lang) || " "}</span></div>`)
    .join("");
}
