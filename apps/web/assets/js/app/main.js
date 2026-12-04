// Testament web app: hash routes, one view at a time.
//   #/signin  #/signup  #/confirm  #/projects  #/new  #/sample  #/p/<id>[/<stage>]
import { initChrome, MARK, codeLines } from "../site.js";
import { api, upload, ApiError } from "./api.js";
import * as auth from "./auth.js";
import { proofReport } from "./report.js";

const view = document.querySelector("#view");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmt = (n) => Number(n).toLocaleString("en-US");
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };
const ICON = {
  arrow: '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  upload: '<svg width="28" height="28" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};
let stopPolling = () => {};

// ---------------------------------------------------------------- chrome
const initialOf = (email) => (email ? email.trim()[0].toUpperCase() : "G");
function renderAccount() {
  const slot = document.querySelector("[data-account]");
  if (!slot) return;
  const brand = document.querySelector(".nav-bar .brand");
  if (brand) brand.setAttribute("href", auth.isSignedIn() ? "#/projects" : "../");
  if (auth.isSignedIn()) {
    const guest = auth.isGuest(), email = auth.currentEmail();
    slot.innerHTML = `${guest ? '<a class="btn btn-quiet btn-small hide-sm" href="#/signup">Create account</a>' : ""}
      <a class="avatar" href="#/account" aria-label="Your account${guest ? " (guest session)" : `, ${esc(email)}`}" title="${guest ? "Guest session" : esc(email)}">${initialOf(guest ? null : email)}</a>`;
  } else {
    slot.innerHTML = `<a class="btn btn-quiet btn-small" href="#/signin">Sign in</a>`;
  }
}
function signOutNow() { auth.signOut(); renderAccount(); go("#/signin"); }
const bar = (used, max) => `<div class="bar" role="progressbar" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${used}"><i style="--p:${Math.min(1, used / max)}"></i></div>`;
function setTitle(t) { document.title = `${t} · Testament`; }
function focusMain() { const h = view.querySelector("h1"); if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); } }

/** Signed in, or a guest session is started on the spot: nobody has to sign up to use Testament. */
async function requireAuth(next) {
  if (auth.isSignedIn()) return true;
  view.innerHTML = `<div class="wrap page narrow"><div class="skeleton"></div><p class="small" role="status">Opening a guest session…</p></div>`;
  try { await auth.startGuest(); renderAccount(); return true; }
  catch (err) {
    try { sessionStorage.setItem("testament-next", next); sessionStorage.setItem("testament-guest-error", err.message); } catch { /* none */ }
    go("#/signin");
    return false;
  }
}
function afterSignIn() {
  let next = "#/projects";
  try { next = sessionStorage.getItem("testament-next") || next; sessionStorage.removeItem("testament-next"); } catch { /* none */ }
  renderAccount();
  go(next);
}

// ---------------------------------------------------------------- auth views
function authShell(title, sub, body, foot) {
  view.innerHTML = `<div class="auth"><div class="card auth-card">
    <h1>${title}</h1><p class="lede">${sub}</p>${body}<div class="auth-foot">${foot}</div></div></div>`;
}
function fieldError(form, name, msg) {
  const input = form.elements[name];
  const box = form.querySelector(`[data-error="${name}"]`);
  if (input) input.setAttribute("aria-invalid", msg ? "true" : "false");
  if (box) box.textContent = msg || "";
}
function formError(form, msg) { const b = form.querySelector("[data-form-error]"); b.textContent = msg || ""; b.hidden = !msg; }
function busy(btn, on, label) { btn.disabled = on; if (label) btn.textContent = on ? label : btn.dataset.label; }

function viewSignIn() {
  setTitle("Sign in");
  authShell("Sign in", "Your projects are where you left them.", `
    <form class="stack" novalidate data-form>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required><span class="error" data-error="email"></span></div>
      <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="current-password" required><span class="error" data-error="password"></span></div>
      <p class="form-error" data-form-error role="alert" hidden></p>
      <button class="btn btn-primary" type="submit" data-label="Sign in">Sign in</button>
    </form>
    <div class="or"><span>or</span></div>
    <button class="btn btn-secondary" type="button" data-guest>Continue without an account</button>`, `New here? <a class="link" href="#/signup">Create an account</a>`);
  const form = view.querySelector("[data-form]");
  let guestError = null;
  try { guestError = sessionStorage.getItem("testament-guest-error"); sessionStorage.removeItem("testament-guest-error"); } catch { /* none */ }
  if (guestError) formError(form, guestError);
  let known = "";
  try { known = sessionStorage.getItem("testament-email") || ""; sessionStorage.removeItem("testament-email"); } catch { /* none */ }
  if (known) form.email.value = known;
  view.querySelector("[data-guest]").addEventListener("click", async (e) => {
    e.currentTarget.disabled = true;
    try { await auth.startGuest(); afterSignIn(); }
    catch (err) { e.currentTarget.disabled = false; formError(form, err.message); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = form.email.value.trim(), password = form.password.value;
    fieldError(form, "email", email ? "" : "Enter your email."); fieldError(form, "password", password ? "" : "Enter your password.");
    if (!email || !password) return;
    const btn = form.querySelector("button[type=submit]"); busy(btn, true, "Signing in…"); formError(form, "");
    try { await auth.signIn(email, password); afterSignIn(); }
    catch (err) {
      busy(btn, false, "Sign in");
      if (err.code === "UserNotConfirmedException") { try { sessionStorage.setItem("testament-email", email); } catch { /* none */ } go("#/confirm"); return; }
      formError(form, err.message);
    }
  });
  focusMain();
}

function viewSignUp() {
  setTitle("Create an account");
  authShell("Create an account", "Free during the beta. We'll email you a code to confirm the address.", `
    <form class="stack" novalidate data-form>
      <div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required><span class="error" data-error="email"></span></div>
      <div class="field"><label for="password">Password</label><input class="input" id="password" name="password" type="password" autocomplete="new-password" minlength="10" required aria-describedby="pw-hint"><span class="hint" id="pw-hint">At least 10 characters, with a lowercase letter and a digit.</span><span class="error" data-error="password"></span></div>
      <p class="form-error" data-form-error role="alert" hidden></p>
      <button class="btn btn-primary" type="submit" data-label="Create account">Create account</button>
    </form>`, `Already have one? <a class="link" href="#/signin">Sign in</a>`);
  const form = view.querySelector("[data-form]");
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = form.email.value.trim(), password = form.password.value;
    const pwOk = password.length >= 10 && /[a-z]/.test(password) && /\d/.test(password);
    fieldError(form, "email", /.+@.+\..+/.test(email) ? "" : "Enter a valid email address.");
    fieldError(form, "password", pwOk ? "" : "Use at least 10 characters, including a lowercase letter and a digit.");
    if (!/.+@.+\..+/.test(email) || !pwOk) return;
    const btn = form.querySelector("button[type=submit]"); busy(btn, true, "Creating…"); formError(form, "");
    try {
      await auth.signUp(email, password);
      if (auth.isGuest()) auth.signOut();
      try { sessionStorage.setItem("testament-email", email); } catch { /* none */ }
      go("#/confirm");
    } catch (err) { busy(btn, false, "Create account"); formError(form, err.message); }
  });
  focusMain();
}

function viewConfirm() {
  setTitle("Confirm your email");
  let email = "";
  try { email = sessionStorage.getItem("testament-email") || ""; } catch { /* none */ }
  authShell("Check your email", `We sent a 6-digit code to ${email ? `<b>${esc(email)}</b>` : "your address"}.`, `
    <form class="stack" novalidate data-form>
      ${email ? "" : `<div class="field"><label for="email">Email</label><input class="input" id="email" name="email" type="email" autocomplete="email" required><span class="error" data-error="email"></span></div>`}
      <div class="field"><label for="code">Code</label><input class="input mono" id="code" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="8" required><span class="error" data-error="code"></span></div>
      <p class="form-error" data-form-error role="alert" hidden></p>
      <button class="btn btn-primary" type="submit" data-label="Confirm">Confirm</button>
      <button class="btn btn-quiet" type="button" data-resend>Send a new code</button>
    </form>`, `<a class="link" href="#/signin">Back to sign in</a>`);
  const form = view.querySelector("[data-form]");
  const who = () => email || form.email.value.trim();
  form.querySelector("[data-resend]").addEventListener("click", async () => {
    try { await auth.resend(who()); formError(form, ""); form.querySelector("[data-resend]").textContent = "Code sent"; }
    catch (err) { formError(form, err.message); }
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const code = form.code.value.trim();
    fieldError(form, "code", code ? "" : "Enter the code from the email.");
    if (!code || !who()) return;
    const btn = form.querySelector("button[type=submit]"); busy(btn, true, "Confirming…"); formError(form, "");
    try {
      await auth.confirm(who(), code);
      try { sessionStorage.setItem("testament-email", who()); } catch { /* none */ }
      go("#/signin");
    } catch (err) { busy(btn, false, "Confirm"); formError(form, err.message); }
  });
  focusMain();
}

// ---------------------------------------------------------------- projects
const STATE_LABEL = { "awaiting-upload": "Not started", queued: "Queued", running: "Running", waiting: "Waiting for you", done: "Done", failed: "Failed" };
function stateChip(p) {
  const cls = p.state === "done" ? "ok" : p.state === "failed" ? "bad" : p.state === "running" || p.state === "queued" ? "run" : p.state === "waiting" ? "wait" : "";
  const label = p.state === "waiting" && p.waitingFor ? (p.waitingFor === "confirm" ? "Confirm the contract" : "Lock the requirements") : STATE_LABEL[p.state] || p.state;
  return `<span class="chip ${cls}">${esc(label)}</span>`;
}
function ago(iso) {
  const s = Math.max(1, (Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  const m = s / 60; if (m < 60) return `${Math.round(m)} min ago`;
  const h = m / 60; if (h < 24) return `${Math.round(h)} h ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

async function viewAccount() {
  if (!(await requireAuth("#/account"))) return;
  setTitle("Your account");
  const guest = auth.isGuest(), email = auth.currentEmail();
  view.innerHTML = `<div class="wrap page account-page">
    <div class="page-head"><div><h1>Your account</h1><p class="lede">${guest ? "A private guest session in this browser. Create an account to keep your work and use it on other devices." : "Your profile, what you've used today, and how your data is handled."}</p></div></div>
    <div class="account-grid">
      <section class="card pad profile" aria-labelledby="pf"><div class="avatar big" aria-hidden="true">${initialOf(guest ? null : email)}</div>
        <div><h2 id="pf">${guest ? "Guest session" : esc(email)}</h2><p class="small"><span class="chip ok">Free beta</span> ${guest ? '<span class="chip">Guest</span>' : ""}</p></div></section>
      <section class="card pad" aria-labelledby="us"><h2 id="us">Today</h2><div data-usage><div class="skeleton"></div></div></section>
      <section class="card pad" aria-labelledby="dt"><h2 id="dt">Your data</h2><ul class="plain">
        <li>Uploaded workbooks are deleted after 24 hours.</li><li>The original macro runs in a sandbox with no internet access.</li>
        <li>Only you can see your projects. Deleting a project deletes every file in it.</li></ul>
        <a class="link" href="#/projects">Manage your projects</a></section>
    </div>
    <div class="row account-actions">${guest ? `<a class="btn btn-primary" href="#/signup">Create a free account</a>` : ""}<button class="btn btn-secondary" type="button" data-signout>Sign out</button></div>
    ${guest ? '<p class="small">Signing out of a guest session ends it: its projects can’t be opened again.</p>' : ""}
  </div>`;
  focusMain();
  view.querySelector("[data-signout]").addEventListener("click", signOutNow);
  const box = view.querySelector("[data-usage]");
  try {
    const u = await api.me();
    const reset = new Date(u.runsResetAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    box.innerHTML = `<dl class="usage">
      <div><dt>Pipeline runs</dt><dd><span><b>${u.runsPerDay - u.runsToday}</b> of ${u.runsPerDay} left</span>${bar(u.runsToday, u.runsPerDay)}<span class="small">Resets at ${esc(reset)}</span></dd></div>
      <div><dt>Uploads this hour</dt><dd><span><b>${u.uploadsPerHour - u.uploadsThisHour}</b> of ${u.uploadsPerHour} left</span>${bar(u.uploadsThisHour, u.uploadsPerHour)}</dd></div>
      <div><dt>Projects</dt><dd><b>${fmt(u.projects)}</b></dd></div></dl>`;
  } catch (err) { box.innerHTML = errorBox(err, "#/account"); }
}

async function viewProjects() {
  if (!(await requireAuth("#/projects"))) return;
  setTitle("Your projects");
  const who = auth.isGuest() ? "Your projects" : `Welcome back${auth.currentEmail() ? `, ${esc(auth.currentEmail().split("@")[0])}` : ""}`;
  view.innerHTML = `<div class="wrap page"><div class="page-head"><div><h1>${who}</h1><p class="lede">Each one is a macro you summoned, with its spec, its port and its proof. <span class="small" data-runs-left></span></p></div>
    <div class="row"><a class="btn btn-secondary" href="#/sample">Run the sample</a><a class="btn btn-primary" href="#/new">Summon a macro ${ICON.arrow}</a></div></div>
    <div data-list><div class="skeleton"></div><div class="skeleton"></div></div></div>`;
  focusMain();
  api.me().then((u) => { const el = view.querySelector("[data-runs-left]"); if (el) el.textContent = `${u.runsPerDay - u.runsToday} of ${u.runsPerDay} runs left today.`; }).catch(() => {});
  const list = view.querySelector("[data-list]");
  if (auth.isGuest()) list.insertAdjacentHTML("beforebegin", `<p class="card notice guest-note">You're in a private guest session: your projects stay in this browser for 30 days. <a class="link" href="#/signup">Create a free account</a> to keep them anywhere.</p>`);
  try {
    const projects = await api.list();
    if (!projects.length) {
      list.innerHTML = `<div class="empty card"><h2>No projects yet</h2><p class="lede">Upload a workbook with a VBA macro, or run the sample first to see every step on a real 30-line pricing macro.</p>
        <div class="row"><a class="btn btn-primary" href="#/new">Summon a macro ${ICON.arrow}</a><a class="btn btn-secondary" href="#/sample">Run the sample</a></div></div>`;
      return;
    }
    list.innerHTML = `<ul class="project-list">${projects.map((p) => `<li><a class="card project-row" href="#/p/${esc(p.projectId)}">
      <span class="pr-name">${esc(p.name || p.filename)}</span><span class="pr-file mono">${esc(p.filename)}</span>
      <span class="pr-when">${ago(p.createdAt)}</span>${stateChip(p)}</a></li>`).join("")}</ul>`;
  } catch (err) { list.innerHTML = errorBox(err, "#/projects"); }
}

function errorBox(err, retry) {
  if (err instanceof ApiError && err.status === 401) { auth.signOut(); renderAccount(); setTimeout(() => go("#/signin"), 0); return ""; }
  return `<div class="card notice bad" role="alert"><b>${esc(err.message)}</b>${retry ? ` <a class="link" href="${retry}" data-retry>Try again</a>` : ""}</div>`;
}

// ---------------------------------------------------------------- new project
const ALLOWED = [".xlsm", ".xls", ".bas"];
function checkFile(f) {
  const ext = (f.name.match(/\.[^.]+$/)?.[0] || "").toLowerCase();
  if (ext === ".xlsb") return "Testament can't read .xlsb. In Excel, choose File > Save As > Excel Macro-Enabled Workbook (.xlsm) and upload that.";
  if (ext === ".xlsx") return "An .xlsx file can't contain macros. Upload the macro-enabled .xlsm version, or export the module as .bas.";
  if (!ALLOWED.includes(ext)) return "Upload an .xlsm, .xls or .bas file.";
  if (f.size > 20 * 1024 * 1024) return "That file is over 20 MB. Remove large data sheets from a copy, or export the module as .bas.";
  if (f.size === 0) return "That file is empty.";
  return "";
}

async function summon(file, name, status) {
  status("Preparing the upload…", 0);
  const created = await api.create(file.name, file.size, name);
  await upload(created.upload, file, (p) => status("Uploading…", p));
  status("Starting the project…", 1);
  await api.start(created.projectId);
  go(`#/p/${created.projectId}`);
}

async function viewNew() {
  if (!(await requireAuth("#/new"))) return;
  setTitle("Summon a macro");
  view.innerHTML = `<div class="wrap page narrow"><a class="back link" href="#/projects">Your projects</a>
    <h1>Summon a macro</h1><p class="lede">Upload the workbook. Testament reads every VBA module and shows you what it can prove before anything runs.</p>
    <form class="card upload-card" novalidate data-form>
      <label class="dropzone" data-drop>
        <input type="file" name="file" accept=".xlsm,.xls,.bas" class="sr-only" data-file>
        ${ICON.upload}<b data-drop-title>Drop a workbook here, or choose a file</b>
        <span class="small">.xlsm, .xls or .bas, up to 20 MB. Uploads are deleted after 24 hours.</span>
      </label>
      <span class="error" data-error="file" role="alert"></span>
      <div class="field"><label for="name">Name <span class="small">(optional)</span></label><input class="input" id="name" name="name" maxlength="80" placeholder="Order pricing"></div>
      <div class="progress" data-progress hidden><div class="bar"><i data-bar></i></div><span class="small" data-status></span></div>
      <p class="form-error" data-form-error role="alert" hidden></p>
      <div class="row"><button class="btn btn-primary" type="submit" data-label="Summon">Summon ${ICON.arrow}</button><a class="btn btn-quiet" href="#/sample">Use the sample instead</a></div>
    </form></div>`;
  focusMain();
  const form = view.querySelector("[data-form]"), input = view.querySelector("[data-file]"), drop = view.querySelector("[data-drop]");
  let file = null;
  const pick = (f) => {
    const msg = f ? checkFile(f) : "";
    fieldError(form, "file", msg);
    file = msg ? null : f;
    view.querySelector("[data-drop-title]").textContent = file ? `${file.name}, ${fmt(Math.ceil(file.size / 1024))} KB` : "Drop a workbook here, or choose a file";
    drop.classList.toggle("has-file", !!file);
    if (file && !form.name.value) form.name.value = file.name.replace(/\.[^.]+$/, "");
  };
  input.addEventListener("change", () => pick(input.files[0]));
  ["dragenter", "dragover"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add("over"); }));
  ["dragleave", "drop"].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove("over"); }));
  drop.addEventListener("drop", (e) => pick(e.dataTransfer.files[0]));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!file) { fieldError(form, "file", "Choose a workbook first."); return; }
    const btn = form.querySelector("button[type=submit]"); btn.disabled = true; formError(form, "");
    const prog = view.querySelector("[data-progress]"); prog.hidden = false;
    try {
      await summon(file, form.name.value.trim(), (msg, p) => { view.querySelector("[data-status]").textContent = msg; view.querySelector("[data-bar]").style.setProperty("--p", p.toFixed(3)); });
    } catch (err) {
      btn.disabled = false; prog.hidden = true;
      if (err instanceof ApiError && err.status === 401) { errorBox(err); return; }
      formError(form, err.message);
    }
  });
}

async function viewSample() {
  if (!(await requireAuth("#/sample"))) return;
  setTitle("Run the sample");
  view.innerHTML = `<div class="wrap page narrow"><h1>Summoning the sample</h1><p class="lede">Pricing.bas: 30 lines that price an order with tier discounts, a volume bonus, a 15% cap and regional tax.</p>
    <div class="card upload-card"><div class="progress"><div class="bar"><i data-bar></i></div><span class="small" data-status>Fetching the sample…</span></div><p class="form-error" data-form-error role="alert" hidden></p></div></div>`;
  focusMain();
  const box = view.querySelector(".upload-card");
  try {
    const blob = await (await fetch(new URL("../assets/samples/Pricing.bas", location.href))).blob();
    await summon(new File([blob], "Pricing.bas", { type: "text/plain" }), "Order pricing (sample)", (msg, p) => {
      view.querySelector("[data-status]").textContent = msg; view.querySelector("[data-bar]").style.setProperty("--p", p.toFixed(3));
    });
  } catch (err) {
    const fe = box.querySelector("[data-form-error]"); fe.hidden = false; fe.innerHTML = `${esc(err.message)} <a class="link" href="#/projects">Back to your projects</a>`;
  }
}

// ---------------------------------------------------------------- project
const STAGES = [
  { key: "summon", label: "Summon", steps: ["extract", "confirm"], what: "Read the workbook, confirm the contract" },
  { key: "confess", label: "Confess", steps: ["trace", "confess", "lock"], what: "Record the original, write the rules" },
  { key: "resurrect", label: "Resurrect", steps: ["resurrect"], what: "Write and repair the port" },
  { key: "prove", label: "Prove", steps: ["prove"], what: "Compare every recorded run" },
  { key: "contract", label: "Contract", steps: [], what: "Export and keep it proven" },
];
function stageStatus(stage, steps) {
  const byStep = Object.fromEntries(steps.map((s) => [s.step, s.status]));
  if (stage.key === "contract") return byStep.prove === "done" ? "done" : "pending";
  const st = stage.steps.map((s) => byStep[s] || "pending");
  if (st.includes("failed")) return "failed";
  if (st.includes("waiting")) return "waiting";
  if (st.includes("running") || st.includes("queued")) return "running";
  if (st.every((s) => s === "done")) return "done";
  return "pending";
}
const STATUS_LABEL = { done: "Done", running: "Running", waiting: "Your turn", failed: "Failed", pending: "Not yet" };

async function viewProject(id, wanted) {
  if (!(await requireAuth(`#/p/${id}`))) return;
  setTitle("Testament");
  view.innerHTML = `<div class="wrap page"><a class="back link" href="#/projects">Your projects</a><div data-project><div class="skeleton tall"></div></div></div>`;
  const host = view.querySelector("[data-project]");
  let data = null, stage = wanted, timer = 0, alive = true, lastSig = "";
  stopPolling = () => { alive = false; clearTimeout(timer); };

  const cache = {};
  const artifact = async (name) => (cache[name] !== undefined ? cache[name] : (cache[name] = await api.artifact(id, name)));
  const invalidate = (...names) => names.forEach((n) => delete cache[n]);

  async function refresh(first) {
    try { data = await api.get(id); }
    catch (err) { host.innerHTML = errorBox(err, `#/p/${id}`); return; }
    if (!alive) return;
    const sig = JSON.stringify(data.steps.map((s) => [s.step, s.status, s.message])) + data.project.state;
    if (sig !== lastSig) {
      lastSig = sig;
      invalidate("requirements.json", "rounds.json", "port.ts", "proof.json", "proposal.json", "extraction.json");
      const statuses = STAGES.map((s) => stageStatus(s, data.steps));
      // with no stage in the address, the page follows the run to wherever it needs you next
      if (!wanted) {
        const i = statuses.findIndex((s) => s === "waiting" || s === "running" || s === "failed");
        stage = STAGES[i >= 0 ? i : statuses.lastIndexOf("done") >= 0 ? statuses.lastIndexOf("done") : 0].key;
      }
      await render();
    }
    const busyState = ["queued", "running", "waiting"].includes(data.project.state);
    if (alive && busyState) timer = setTimeout(() => refresh(false), 1500);
  }

  async function render() {
    const p = data.project;
    setTitle(p.name || p.filename);
    const statuses = STAGES.map((s) => stageStatus(s, data.steps));
    host.innerHTML = `
      <div class="project-head"><div><h1>${esc(p.name || p.filename)}</h1><p class="small"><span class="mono">${esc(p.filename)}</span>, started ${ago(p.createdAt)}</p></div>
        <div class="row">${stateChip(p)}<button class="btn btn-danger btn-small" type="button" data-delete>Delete</button></div></div>
      <div class="project-grid">
        <nav class="stages" aria-label="Stages">${STAGES.map((s, i) => `<a class="stage s-${statuses[i]}" href="#/p/${esc(id)}/${s.key}" ${s.key === stage ? 'aria-current="step"' : ""}>
          <span class="dot" aria-hidden="true"></span><span><b>${s.label}</b><span class="small">${STATUS_LABEL[statuses[i]]}: ${s.what}</span></span></a>`).join("")}</nav>
        <section class="stage-body" aria-live="polite" data-body><div class="skeleton tall"></div></section>
      </div>
      <details class="activity card"><summary>Activity</summary><ol>${data.events.slice().reverse().map((e) => `<li><span class="mono small">${new Date(e.at).toLocaleTimeString()}</span> <b>${esc(e.step)}</b> ${esc(e.message || e.status)}</li>`).join("")}</ol></details>`;
    host.querySelector("[data-delete]").addEventListener("click", () => confirmDelete(id, host));
    const body = host.querySelector("[data-body]");
    try { await STAGE_VIEWS[stage](body, { id, data, artifact, refresh: () => { lastSig = ""; refresh(false); }, status: statuses[STAGES.findIndex((s) => s.key === stage)] }); }
    catch (err) { body.innerHTML = errorBox(err, `#/p/${id}/${stage}`); }
  }

  await refresh(true);
  focusMain();
}

function confirmDelete(id, host) {
  const head = host.querySelector(".project-head .row");
  head.innerHTML = `<span class="small">Delete this project and every file in it?</span><button class="btn btn-danger btn-small" type="button" data-yes>Delete for good</button><button class="btn btn-quiet btn-small" type="button" data-no>Keep it</button>`;
  head.querySelector("[data-no]").addEventListener("click", () => route());
  head.querySelector("[data-yes]").addEventListener("click", async () => {
    try { await api.remove(id); go("#/projects"); } catch (err) { head.innerHTML = `<span class="error">${esc(err.message)}</span>`; }
  });
}

const stepOf = (data, name) => data.steps.find((s) => s.step === name) || { status: "pending" };
function stepLine(s, label) {
  const cls = s.status === "done" ? "ok" : s.status === "failed" ? "bad" : s.status === "running" || s.status === "queued" ? "run" : s.status === "waiting" ? "wait" : "";
  return `<div class="step-line"><span class="chip ${cls}">${esc(STATUS_LABEL[s.status] || s.status)}</span><span><b>${label}</b>${s.message ? ` <span class="small">${esc(s.message)}</span>` : ""}</span></div>`;
}
const waitingNote = (text) => `<p class="small muted-note">${text}</p>`;

// ---------- Summon: coverage + contract confirmation ----------
async function stageSummon(body, ctx) {
  const ex = stepOf(ctx.data, "extract"), cf = stepOf(ctx.data, "confirm");
  let html = `<h2>Summon</h2>${stepLine(ex, "Read the workbook")}${stepLine(cf, "Confirm the contract")}`;
  if (ex.status === "running" || ex.status === "queued" || ex.status === "pending") { body.innerHTML = html + waitingNote("Reading the VBA and the workbook structure. This takes a few seconds."); return; }
  if (ex.status === "failed") { body.innerHTML = html + `<div class="notice bad card">${esc(ex.message)}</div>`; return; }
  const extraction = await ctx.artifact("extraction.json");
  if (extraction) {
    html += `<h3>Coverage</h3><div class="table-scroll"><table class="data"><thead><tr><th scope="col">Procedure</th><th scope="col">Kind</th><th scope="col">Lines</th><th scope="col">Can it be proven?</th></tr></thead><tbody>
      ${extraction.procedures.map((p) => `<tr><td class="mono">${esc(p.module)}.${esc(p.name)}</td><td>${esc(p.kind)}${p.params?.length ? `, ${p.params.length} inputs` : ""}</td><td class="mono">${p.start_line} to ${p.end_line}</td>
        <td>${p.portable ? '<span class="chip ok">Yes</span>' : `<span class="chip bad">Flagged</span> <span class="small">${esc((p.reasons || []).join("; "))}</span>`}</td></tr>`).join("")}</tbody></table></div>`;
  }
  const proposal = await ctx.artifact("proposal.json");
  if (!proposal) { body.innerHTML = html; return; }
  const c = proposal.contract, editable = cf.status === "waiting";
  const notes = Object.fromEntries((proposal.notes || []).map((n) => [n.field, n]));
  html += `<h3>Contract for ${esc(c.entry.module)}.${esc(c.entry.procedure)}</h3>
    <p class="small">${editable ? "Check each input's range. Testament generates the 1,000 test inputs from it, so a wrong range means a weak proof. Ranges marked assumed were guessed from the code." : "Confirmed. The 1,000 test inputs were generated from these ranges."}</p>
    <form data-contract novalidate><div class="table-scroll"><table class="data"><thead><tr><th scope="col">Input</th><th scope="col">Type</th><th scope="col">Range or values</th><th scope="col">Evidence</th></tr></thead><tbody>
    ${c.inputs.map((inp, i) => `<tr><td class="mono">${esc(inp.name)}</td><td>${esc(inp.type)}</td><td>${rangeEditor(inp, i, editable)}</td>
      <td class="small">${esc((notes[inp.name]?.evidence || []).join("; "))}${notes[inp.name]?.assumed ? ' <span class="chip">assumed</span>' : ""}</td></tr>`).join("")}
    </tbody></table></div>
    <p class="small">Output: ${c.outputs.map((o) => `<span class="mono">${esc(o.name)}</span> (${esc(o.type)}${o.decimals !== undefined ? `, ${o.decimals} decimals` : ""})`).join(", ")}</p>
    ${editable ? `<p class="form-error" data-form-error role="alert" hidden></p><div class="row"><button class="btn btn-primary" type="submit">Confirm and record the original ${ICON.arrow}</button></div>` : ""}</form>`;
  body.innerHTML = html;
  const form = body.querySelector("[data-contract]");
  if (!editable) return;
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const edited = structuredClone(c);
    try {
      edited.inputs = c.inputs.map((inp, i) => readRange(form, inp, i));
    } catch (err) { formError(form, err.message); return; }
    const btn = form.querySelector("button[type=submit]"); const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Confirming…"; formError(form, "");
    try { await api.confirm(ctx.id, edited, proposal.cells); go(`#/p/${ctx.id}`); }
    catch (err) { btn.disabled = false; btn.innerHTML = label; formError(form, err.message); }
  });
}
function rangeEditor(inp, i, editable) {
  const dis = editable ? "" : "disabled";
  if (inp.type === "number" || inp.type === "integer")
    return `<div class="range"><input class="input mono sm" name="min${i}" value="${inp.min}" aria-label="${esc(inp.name)} minimum" inputmode="decimal" ${dis}><span>to</span><input class="input mono sm" name="max${i}" value="${inp.max}" aria-label="${esc(inp.name)} maximum" inputmode="decimal" ${dis}>${inp.type === "number" ? `<input class="input mono sm" name="dec${i}" value="${inp.decimals ?? ""}" aria-label="${esc(inp.name)} decimals" inputmode="numeric" ${dis}><span>dp</span>` : ""}</div>`;
  if (inp.type === "enum") return `<input class="input mono" name="vals${i}" value="${esc(inp.values.join(", "))}" aria-label="${esc(inp.name)} values" ${dis}>`;
  if (inp.type === "string") return `<input class="input mono" name="pat${i}" value="${esc(inp.pattern)}" aria-label="${esc(inp.name)} pattern" ${dis}>`;
  if (inp.type === "date") return `<span class="mono">${esc(inp.from)} to ${esc(inp.to)}</span>`;
  return `<span class="mono">true / false</span>`;
}
function readRange(form, inp, i) {
  const out = { ...inp };
  const num = (n, label) => { const v = Number(String(form.elements[n].value).trim()); if (!Number.isFinite(v)) throw new Error(`${inp.name}: the ${label} must be a number.`); return v; };
  if (inp.type === "number" || inp.type === "integer") {
    out.min = num(`min${i}`, "minimum"); out.max = num(`max${i}`, "maximum");
    if (out.min > out.max) throw new Error(`${inp.name}: the minimum is above the maximum.`);
    if (inp.type === "number") out.decimals = num(`dec${i}`, "decimals");
  } else if (inp.type === "enum") {
    out.values = form.elements[`vals${i}`].value.split(",").map((v) => v.trim()).filter(Boolean);
    if (!out.values.length) throw new Error(`${inp.name}: list at least one value.`);
  } else if (inp.type === "string") out.pattern = form.elements[`pat${i}`].value;
  return out;
}

// ---------- Confess: recorded runs + requirements ----------
async function stageConfess(body, ctx) {
  const tr = stepOf(ctx.data, "trace"), co = stepOf(ctx.data, "confess"), lk = stepOf(ctx.data, "lock");
  let html = `<h2>Confess</h2>${stepLine(tr, "Record the original")}${stepLine(co, "Write the requirements")}${stepLine(lk, "Lock the requirements")}`;
  const reqs = co.status === "done" ? await ctx.artifact("requirements.json") : null;
  if (!reqs) {
    body.innerHTML = html + waitingNote(tr.status === "pending" ? "Starts when you confirm the contract in Summon." : "The original macro runs in LibreOffice on 1,000 generated inputs, then the model writes down every rule it follows, each citing its lines.");
    return;
  }
  const editable = lk.status === "waiting";
  const mod = Object.keys(reqs.source)[0];
  const span = reqs.spans[0] || { module: mod, start: 1, end: 9999 };
  body.innerHTML = html + `
    <p class="small">${editable ? "Hover a requirement to see the lines it cites. Edit anything that's wrong; every citation must point at real lines. Nothing is ported until you lock them." : "Locked. The port and the proof are held to these requirements."}</p>
    <div class="confess window">
      <div class="window-bar"><span class="dots"><i></i><i></i><i></i></span><span>${esc(span.module)}, lines ${span.start} to ${span.end}</span><span class="grow"></span><span>${reqs.items.length} requirements</span></div>
      <div class="split"><div class="code-block" data-code>${codeLines(reqs.source[span.module] || "", "vba", span.start, span.end)}</div>
        <ul class="req-list" data-reqs></ul></div></div>
    ${editable ? `<form class="add-req card" data-add novalidate><h3>Add a requirement</h3>
      <div class="field"><label for="nr-text">Text (EARS)</label><textarea class="input" id="nr-text" name="text" placeholder="IF the discount exceeds 0.15 THEN THE SYSTEM SHALL cap it at 0.15."></textarea></div>
      <div class="field"><label for="nr-cite">Citation</label><input class="input mono" id="nr-cite" name="citation" placeholder="${esc(span.module)}:16-16"></div>
      <p class="form-error" data-form-error role="alert" hidden></p><button class="btn btn-secondary" type="submit">Add</button></form>
      <div class="row sticky-actions"><p class="small" data-lock-note></p><button class="btn btn-primary" type="button" data-lock>Lock all and write the port ${ICON.arrow}</button></div>` : ""}`;
  let items = reqs.items;
  const list = body.querySelector("[data-reqs]"), code = body.querySelector("[data-code]");
  const lightUp = (cite) => {
    const m = /:(\d+)-(\d+)$/.exec(cite || ""); const a = m ? +m[1] : -1, b = m ? +m[2] : -1;
    code.querySelectorAll(".ln").forEach((ln) => { const n = +ln.dataset.line; ln.classList.toggle("lit", n >= a && n <= b); });
  };
  const draw = () => {
    list.innerHTML = items.map((it, i) => `<li class="req ${it.locked ? "locked" : ""}" data-i="${i}" tabindex="0">
      <div class="req-top"><span class="id mono">${esc(it.req.id)}</span><span class="cite mono">${esc(it.req.citation)}</span>${it.locked ? '<span class="chip ok">Locked</span>' : ""}${it.author === "user" ? '<span class="chip">Edited</span>' : ""}</div>
      <p>${esc(it.req.text)}</p>
      ${editable ? `<div class="req-actions"><button class="btn btn-quiet btn-small" type="button" data-act="edit">Edit</button><button class="btn btn-quiet btn-small" type="button" data-act="${it.locked ? "unlock" : "lock"}">${it.locked ? "Unlock" : "Lock"}</button><button class="btn btn-quiet btn-small" type="button" data-act="delete">Delete</button></div>` : ""}
    </li>`).join("");
    const note = body.querySelector("[data-lock-note]");
    if (note) note.textContent = `${items.filter((x) => x.locked).length} of ${items.length} locked`;
  };
  draw();
  lightUp(items[0]?.req.citation);
  list.addEventListener("mouseover", (e) => { const li = e.target.closest(".req"); if (li) lightUp(items[+li.dataset.i].req.citation); });
  list.addEventListener("focusin", (e) => { const li = e.target.closest(".req"); if (li) lightUp(items[+li.dataset.i].req.citation); });
  if (!editable) return;
  const apply = async (edit, onError) => {
    try { items = await api.edit(ctx.id, edit); draw(); }
    catch (err) { onError ? onError(err.message) : alertIn(list, err.message); }
  };
  list.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-act]"); if (!btn) return;
    const li = btn.closest(".req"), it = items[+li.dataset.i];
    if (btn.dataset.act === "lock") apply({ op: "lock", id: it.req.id });
    if (btn.dataset.act === "unlock") apply({ op: "unlock", id: it.req.id });
    if (btn.dataset.act === "delete") apply({ op: "delete", id: it.req.id });
    if (btn.dataset.act === "edit") {
      li.innerHTML = `<form class="stack" novalidate><div class="field"><label for="e-text">Text</label><textarea class="input" id="e-text" name="text">${esc(it.req.text)}</textarea></div>
        <div class="field"><label for="e-cite">Citation</label><input class="input mono" id="e-cite" name="citation" value="${esc(it.req.citation)}"></div>
        <p class="form-error" data-form-error role="alert" hidden></p><div class="row"><button class="btn btn-primary btn-small" type="submit">Save</button><button class="btn btn-quiet btn-small" type="button" data-cancel>Cancel</button></div></form>`;
      const f = li.querySelector("form");
      f.text.focus();
      f.querySelector("[data-cancel]").addEventListener("click", draw);
      f.addEventListener("submit", (ev) => { ev.preventDefault(); apply({ op: "update", id: it.req.id, text: f.text.value.trim(), citation: f.citation.value.trim() }, (m) => formError(f, m)); });
    }
  });
  const add = body.querySelector("[data-add]");
  add.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!add.text.value.trim() || !add.citation.value.trim()) { formError(add, "Write the requirement and the lines it cites."); return; }
    apply({ op: "add", text: add.text.value.trim(), citation: add.citation.value.trim() }, (m) => formError(add, m)).then(() => { if (!add.querySelector("[data-form-error]").textContent) { add.reset(); formError(add, ""); } });
  });
  body.querySelector("[data-lock]").addEventListener("click", async (e) => {
    const btn = e.currentTarget; const label = btn.innerHTML; btn.disabled = true; btn.textContent = "Locking…";
    try { await api.edit(ctx.id, { op: "lockAll" }); await api.lock(ctx.id); go(`#/p/${ctx.id}`); }
    catch (err) { btn.disabled = false; btn.innerHTML = label; alertIn(list, err.message); }
  });
}
function alertIn(el, msg) {
  let b = el.parentElement.querySelector(".inline-alert");
  if (!b) { b = document.createElement("p"); b.className = "inline-alert form-error"; b.setAttribute("role", "alert"); el.before(b); }
  b.textContent = msg;
}

// ---------- Resurrect: rounds + port ----------
async function stageResurrect(body, ctx) {
  const rs = stepOf(ctx.data, "resurrect");
  let html = `<h2>Resurrect</h2>${stepLine(rs, "Write and repair the TypeScript port")}`;
  const rounds = rs.status === "pending" ? null : await ctx.artifact("rounds.json");
  if (!rounds || !rounds.length) { body.innerHTML = html + waitingNote(rs.status === "pending" ? "Starts when you lock the requirements in Confess." : "The model writes the port, Testament runs it against every recorded run, and sends back what differs. Up to five rounds."); return; }
  const port = rs.status === "done" ? await ctx.artifact("port.ts") : rounds.at(-1).code;
  html += `<ol class="rounds-list">${rounds.map((r) => `<li class="card"><b>Round ${r.round}</b>
      ${r.loadError ? `<span class="bad">Did not load: ${esc(r.loadError)}</span>` : `<span class="mono">${fmt(r.matched)} / ${fmt(r.total)}</span><div class="bar"><i style="--p:${r.matchPct / 100}"></i></div><span class="mono">${r.matchPct}%</span>`}
      ${r.diff?.length ? `<span class="small">${r.diff.filter((d) => d.startsWith("+")).length} lines added, ${r.diff.filter((d) => d.startsWith("-")).length} removed</span>` : ""}</li>`).join("")}</ol>
    <div class="window"><div class="window-bar"><span class="dots"><i></i><i></i><i></i></span><span>${rs.status === "done" ? "port.ts" : "latest round"}</span></div><div class="code-block">${codeLines(port || "", "ts")}</div></div>`;
  body.innerHTML = html;
}

// ---------- Prove: the report ----------
async function stageProve(body, ctx) {
  const pv = stepOf(ctx.data, "prove");
  let html = `<h2>Prove</h2>${stepLine(pv, "Compare every recorded run")}`;
  const proof = pv.status === "done" ? await ctx.artifact("proof.json") : null;
  if (!proof) { body.innerHTML = html + waitingNote("Runs after the port is written: every recorded input goes through the port, and each answer is compared with the original's."); return; }
  const cls = proof.verdict === "equivalent" ? "ok" : "bad";
  const verdict = { equivalent: "Equivalent", diverges: "Diverges", "insufficient-evidence": "Not enough runs to say" }[proof.verdict] || proof.verdict;
  html += `<div class="verdict-card window"><div class="v-top"><div class="v-word ${cls}">${verdict}</div><div class="v-num mono">${fmt(proof.matched)}<small> / ${fmt(proof.n)}</small></div></div>
      <div class="bar"><i style="--p:${proof.matchPct / 100}"></i></div><p>${esc(proof.summary)}</p></div>
    <h3>Generated over</h3><div class="table-scroll"><table class="data"><tbody>${Object.entries(proof.domain).map(([k, v]) => `<tr><td class="mono">${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}
      <tr><td class="mono">seed</td><td class="mono">${esc(proof.seed)}</td></tr></tbody></table></div>`;
  if (proof.mismatches?.length) {
    html += `<h3>Where it differs (${fmt(proof.mismatchCount)}${proof.mismatchCount > proof.mismatches.length ? `, first ${proof.mismatches.length} shown` : ""})</h3>
      <div class="table-scroll"><table class="data"><thead><tr><th scope="col">Input</th><th scope="col">Original</th><th scope="col">Port</th><th scope="col">Likely breaks</th></tr></thead><tbody>
      ${proof.mismatches.map((m) => `<tr><td class="mono small">${esc(Object.entries(m.inputs).map(([k, v]) => `${k}=${JSON.stringify(v)}`).join(", "))}</td>
        <td class="mono">${esc(typeof m.expected === "object" && m.expected ? `error: ${m.expected.error}` : m.expected)}</td>
        <td class="mono bad">${esc(typeof m.actual === "object" && m.actual ? `error: ${m.actual.error}` : m.actual)}</td>
        <td>${m.explanation?.unexplained ? '<span class="small">Unexplained</span>' : (m.explanation?.suspects || []).slice(0, 2).map((s) => `<span class="chip">${esc(s.requirementId)}</span>`).join(" ")}</td></tr>`).join("")}</tbody></table></div>`;
  }
  html += `<p class="small">${esc(proof.coverage?.note || "")}</p>
    <div class="card pad report-card"><div><h3>Hand it to your manager or auditor</h3>
      <p class="small">One document with the verdict, how it was checked, every rule with the VBA lines it comes from, and what the proof covers.</p></div>
      <button class="btn btn-primary" type="button" data-report>Download the proof report</button><p class="form-error" data-report-error role="alert" hidden></p></div>`;
  body.innerHTML = html;
  body.querySelector("[data-report]").addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const reqs = await ctx.artifact("requirements.json");
      const md = proofReport({ proof, reqs, project: ctx.data?.project });
      const name = String(proof.entry || "macro").split(".").pop().replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(new Blob([md], { type: "text/markdown" })), download: `${name}-proof-report.md` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (err) { const b = body.querySelector("[data-report-error]"); b.hidden = false; b.textContent = err.message; }
    btn.disabled = false;
  });
}

// ---------- Contract: export ----------
async function stageContract(body, ctx) {
  const pv = stepOf(ctx.data, "prove");
  if (pv.status !== "done") { body.innerHTML = `<h2>Contract</h2>${waitingNote("Ready when the proof finishes. You'll get a repository that keeps re-running this proof on every change.")}`; return; }
  const proof = await ctx.artifact("proof.json");
  const slug = String(proof?.entry || "testament-port").split(".").pop().replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  body.innerHTML = `<h2>Contract</h2>
    <p class="lede">A repository with the port, the 1,000 recorded runs, the spec for Kiro, a hook that re-checks on save, and a GitHub workflow that names the rule a change breaks.</p>
    <div class="export-grid">
      <div class="card pad"><h3>Download</h3><p class="small">The whole repository as a zip. Run <span class="mono">npm install</span>, then <span class="mono">npm test</span>.</p>
        <button class="btn btn-primary" type="button" data-zip>Download ${esc(slug)}.zip</button><p class="form-error" data-zip-error role="alert" hidden></p></div>
      <form class="card pad" data-gh novalidate><h3>Push to GitHub</h3>
        <p class="small">Creates a new repository you own, in one commit. Use a token with permission to create repositories. It is used for this push only and never stored.</p>
        <div class="field"><label for="gh-token">GitHub token</label><input class="input mono" id="gh-token" name="token" type="password" autocomplete="off" spellcheck="false"></div>
        <div class="field"><label for="gh-name">Repository name</label><input class="input mono" id="gh-name" name="name" value="${esc(slug)}"></div>
        <label class="check-row"><input type="checkbox" name="private" checked> Private repository</label>
        <p class="form-error" data-form-error role="alert" hidden></p><div data-gh-result></div>
        <button class="btn btn-secondary" type="submit">Push to GitHub</button></form>
    </div>
    <div class="card pad kiro-card"><h3>Open it in Kiro</h3>
      <ol class="steps">
        <li>Open the folder in Kiro and run <span class="mono">npm install</span>. Kiro picks up the spec (<span class="mono">.kiro/specs</span>), the steering, the hooks and the <span class="mono">testament</span> MCP server on its own.</li>
        <li>Ask Kiro's agent for a change, for example "raise the discount cap". It reads the rules with <span class="mono">list_requirements</span>, edits, runs <span class="mono">check_contract</span>, and tells you which rule a change breaks instead of calling it done.</li>
        <li>Saving a file in <span class="mono">src/</span> re-runs the proof, and every pull request runs it in CI.</li>
      </ol>
      <p class="small">Working on several macros? Install the <a class="link" href="https://github.com/sankalp2515/Testament/tree/main/kiro-power" target="_blank" rel="noopener">Testament Kiro Power</a> (Powers, then Add Custom Power, then Import power from GitHub).</p></div>`;
  body.querySelector("[data-zip]").addEventListener("click", async (e) => {
    const btn = e.currentTarget; btn.disabled = true;
    try {
      const blob = await api.exportZip(ctx.id);
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${slug}.zip` });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch (err) { const b = body.querySelector("[data-zip-error]"); b.hidden = false; b.textContent = err.message; }
    btn.disabled = false;
  });
  const gh = body.querySelector("[data-gh]");
  gh.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!gh.token.value.trim() || !/^[A-Za-z0-9._-]{1,100}$/.test(gh.name.value.trim())) { formError(gh, "Enter a token, and a repository name using letters, digits, '.', '_' or '-'."); return; }
    const btn = gh.querySelector("button[type=submit]"); btn.disabled = true; formError(gh, "");
    try {
      const r = await api.github(ctx.id, gh.token.value.trim(), gh.name.value.trim(), gh.private.checked);
      gh.token.value = "";
      gh.querySelector("[data-gh-result]").innerHTML = `<p class="notice ok card">Pushed. <a class="link" href="${esc(r.url)}" target="_blank" rel="noopener">Open the repository</a></p>`;
    } catch (err) { formError(gh, err.message); }
    btn.disabled = false;
  });
}

const STAGE_VIEWS = { summon: stageSummon, confess: stageConfess, resurrect: stageResurrect, prove: stageProve, contract: stageContract };

// ---------------------------------------------------------------- router
function route() {
  stopPolling();
  const h = location.hash || "#/projects";
  const parts = h.replace(/^#\/?/, "").split("/");
  window.scrollTo(0, 0);
  if (parts[0] === "signin") return viewSignIn();
  if (parts[0] === "signup") return viewSignUp();
  if (parts[0] === "confirm") return viewConfirm();
  if (parts[0] === "new") return viewNew();
  if (parts[0] === "sample") return viewSample();
  if (parts[0] === "account") return viewAccount();
  if (parts[0] === "p" && parts[1]) return viewProject(parts[1], STAGE_VIEWS[parts[2]] ? parts[2] : null);
  return viewProjects();
}

document.querySelectorAll("[data-mark]").forEach((a) => a.insertAdjacentHTML("afterbegin", MARK));
initChrome();
renderAccount();
addEventListener("hashchange", route);
// "Try again" links point at the current hash, so the hash does not change: re-run the route by hand
view.addEventListener("click", (e) => {
  if (!e.target.closest("[data-retry]")) return;
  e.preventDefault();
  route();
});
route();
