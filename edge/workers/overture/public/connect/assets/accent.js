// The shell script every page loads (Overture's and Fermata's). First, it
// applies the visitor's accent before first paint (D-88): read from this
// browser's localStorage only, accepted only from the fixed set, nothing
// written and nothing sent. The page reads fine without it.
(() => {
  const ACCENTS = ["indigo","blue","sky","violet","orange"];
  try {
    const stored = window.localStorage.getItem("overture-accent");
    if (typeof stored === "string" && ACCENTS.includes(stored)) document.documentElement.dataset.accent = stored;
  } catch {
    // Storage unavailable: the default accent applies.
  }
})();
// A focused text field is shown whole, with room for both focus rings
// (D-124, 2.4.11): WebKit scrolls only far enough to show its caret line,
// leaving the rings past the window's edge. scrollIntoView keeps the
// fields' scroll-margin; nothing is read, written or sent.
document.addEventListener("focusin", (e) => {
  const t = e.target;
  if (t && typeof t.matches === "function" && t.matches("input, select, textarea")) t.scrollIntoView({ block: "nearest", inline: "nearest" });
});
