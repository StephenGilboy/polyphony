// The focus-trap defect: Tab never leaves this button.
document.getElementById("trap")?.addEventListener("keydown", (event) => {
  if (event.key === "Tab") event.preventDefault();
});
