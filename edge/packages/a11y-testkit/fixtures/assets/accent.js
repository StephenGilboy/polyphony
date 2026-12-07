// Applies the visitor's accent before first paint (D-88): read from
// localStorage only, nothing sent anywhere; the page reads fine without it.
try {
  const accent = window.localStorage.getItem("fixture-accent");
  if (accent && /^[a-z]+$/.test(accent)) document.documentElement.dataset.accent = accent;
} catch {
  // storage unavailable: the default accent applies
}
