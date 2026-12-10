// Applies the visitor's accent before first paint (D-88): read from this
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
