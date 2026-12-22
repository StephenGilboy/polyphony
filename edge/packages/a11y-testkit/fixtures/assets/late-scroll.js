// The late-scroll fixture: Tab from #before moves focus to #late at once and
// scrolls it into view only at the next frame. WebKit too reveals a focused
// element after the key press has returned (on a zero-delay timer), and a
// busy runner can stretch that the same way. The walk must measure #late
// where the visitor sees it, after the scroll.
document.addEventListener("keydown", (event) => {
  const late = document.getElementById("late");
  if (event.key !== "Tab" || event.shiftKey || !late || document.activeElement !== document.getElementById("before")) return;
  event.preventDefault();
  late.focus({ preventScroll: true });
  requestAnimationFrame(() => late.scrollIntoView({ block: "center" }));
});
