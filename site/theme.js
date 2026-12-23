// Runs before the page draws, so dark mode never flashes white first.
(() => {
  const root = document.documentElement, system = matchMedia("(prefers-color-scheme: dark)");
  let saved = null;
  try { saved = localStorage.getItem("theme"); } catch { /* storage is off */ }
  const button = document.createElement("button");
  button.id = "theme"; button.type = "button";
  const apply = () => {
    const dark = saved ? saved == "dark" : system.matches;
    root.dataset.theme = dark ? "dark" : "light";
    button.textContent = dark ? "Light mode" : "Dark mode";
  };
  button.onclick = () => {
    saved = root.dataset.theme == "dark" ? "light" : "dark";
    try { localStorage.setItem("theme", saved); } catch { /* lasts until the page closes */ }
    apply();
  };
  system.addEventListener("change", apply);
  addEventListener("storage", e => { if (e.key == "theme") { saved = e.newValue; apply(); } });
  apply();
  addEventListener("DOMContentLoaded", () => document.querySelector("header").append(button));
})();
