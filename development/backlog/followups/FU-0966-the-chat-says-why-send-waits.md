---
id: FU-966
picked_up_by: "its own small PR"
status: "done: Send says why it waits, and the human check says it is running and ends when it runs out of time"
---

Two gaps FU-831 left on `/chat`, and a third they lead to.

- Pressing Send while an answer is coming did nothing and said nothing. With the box already emptied by the first Send, the browser said "Please fill out this field" instead.
- During Turnstile's check the page said "Answering..." with no Stop. A check that needs the visitor gives up after about 2 minutes; the page ignored that, and the widget started over by itself, so it could say "Answering..." until a reload.
- A question refused after the visitor had typed another one was taken off the page, and its words were lost.
