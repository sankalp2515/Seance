import { initChrome, MARK } from "./site.js";
import { initHero } from "./hero.js";
import { initLanding } from "./landing.js";

document.querySelectorAll("[data-mark]").forEach((a) => a.insertAdjacentHTML("afterbegin", MARK));
initChrome();
initHero();
initLanding();
