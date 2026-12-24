---
id: FU-982
picked_up_by: "The next chat PR"
status: "open"
---

FU-966's code review (round 1) found it. On `/chat`, when Turnstile asks the visitor to do something, the page now says so and they move to the widget. Once the check is solved the widget disappears, and focus falls to the page body. Someone using a keyboard or a screen reader has to find the question box again.

`check()` in `edge/workers/overture/public/connect/assets/chat.js` resets the widget as soon as it has an answer. Put focus back in the question box then, as Send and Stop already do (D-122), but only when the visitor was in the widget: focus they have moved somewhere else stays there, and a check that never showed itself moves nothing. The widget is a cross-origin frame, so look at where focus is before the reset. Do the same when the check fails or runs out of time.

Done when tests show focus back in the question box after a solved, a failed and a timed-out check that had focus, and left alone otherwise; and when it has been seen once with the real widget (Turnstile's public test key that always asks for a click).
