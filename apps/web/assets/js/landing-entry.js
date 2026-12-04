import { initChrome, MARK } from "./site.js";
import { initHero } from "./hero.js";
import { initLanding } from "./landing.js";
import { sessionSummary } from "./app/auth.js";

document.querySelectorAll("[data-mark]").forEach((a) => a.insertAdjacentHTML("afterbegin", MARK));

// Signed in? The landing page should say so: your account and your projects, not "Sign in".
// Reads only what this browser already stores; no network, no tokens.
const me = sessionSummary();
if (me.signedIn) {
  const initial = me.email ? me.email.trim()[0].toUpperCase() : "G";
  const label = me.guest ? "Your account (guest session)" : `Your account, ${me.email}`;
  document.querySelectorAll('a[href="app/#/signin"]').forEach((a) => {
    if (a.classList.contains("btn")) {
      const av = document.createElement("a");
      av.className = "avatar"; av.href = "app/#/account"; av.textContent = initial;
      av.setAttribute("aria-label", label); av.title = me.guest ? "Guest session" : me.email;
      a.replaceWith(av);
    } else { a.href = "app/#/account"; a.textContent = "Your account"; }
  });
  document.querySelectorAll('.nav-end a.btn-primary[href="app/#/new"]').forEach((a) => { a.href = "app/#/projects"; a.textContent = "Your projects"; });
}

initChrome();
initHero();
initLanding();
