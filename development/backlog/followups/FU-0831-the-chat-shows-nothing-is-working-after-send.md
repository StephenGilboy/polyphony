---
id: FU-831
picked_up_by: "An Overture chat UI story"
status: "done: the question and 'Answering...' show from Send"
---

OVT-0007's D-125 pass (Stephen, staging `/chat`, 2026-12-21): "When I hit send it didn't show me anything was working". After Send the page gives no visible sign that an answer is coming until text arrives (Workers AI plus Tool calls can take many seconds). D-122 bans a typing effect, blinking cursor and animated dots, and puts "Answering" only in the status region, which is for screen readers; nothing sighted people see says the same.

Add a visible, static working state from Send until the first text or an error: for example the new turn appears at once with the question and an "Answering..." line (static text, no animation, respecting reduced motion), Send disabled while Stop shows, and the Tool line ("Looked up ...") shown as it happens. Keep it in step with the status region so sighted and screen reader users get the same steps. Done when a browser test pins the visible state between Send and the first text event, and Stephen's next pass calls it clear.

Done in its own fix PR: the new turn shows at Send, with the question and a still "Answering..." line until the first text, an error or Stop, in step with the status region; `chat.spec.ts` pins the state in a real browser. Send isn't disabled while an answer comes, because D-123 has no disabled submit buttons; a second Send does nothing until the first turn ends, as before.
`/accessibility` (ACC-0005) lists this gap. Closing this follow-up turns that page's test red until the line is dropped.
