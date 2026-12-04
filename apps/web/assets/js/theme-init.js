// Runs before first paint (classic script in <head>): light by default, a saved choice wins.
(function () {
  var t = null;
  try { t = localStorage.getItem("testament-theme"); } catch (e) { /* storage blocked */ }
  document.documentElement.dataset.theme = t === "dark" ? "dark" : "light";
})();
