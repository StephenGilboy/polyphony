---
id: FU-830
picked_up_by: "An Overture chat a11y story"
status: "open"
---

OVT-0007's D-125 pass (Stephen, VoiceOver on staging `/chat`, 2026-12-21): "VoiceOver can't get into the agent's answers". The answers were on screen (his screenshot shows three turns, each "You asked" / "Answer from <model>" with its text), so the turns render, but VoiceOver couldn't reach or read them. The automated proof passed: the testkit's virtual reader and `chat announcements` (D-121, D-122) and `chat.spec.ts` in three engines, so they don't model what VoiceOver does with this markup.

Start by reproducing with VoiceOver in Safari: VO+arrow and VO+Cmd+H into `#chat-turns`, and the live announcements while an answer streams. Candidates to check: the turns list sits in a `section` whose heading is visually hidden and the list `ol` may be read as one group; each answer `article` is `aria-busy="true"` while it streams and would stay so only if the stream never closes (VoiceOver skips busy content); the status region's paragraph announcements never fired; focus stays in the textarea, so VO's cursor is inside a form field. Fix, then add the failing behaviour to the testkit's virtual reader so the gate catches it, and repeat the human pass (D-125). Done when a VoiceOver user can hear an answer while it arrives and move to it and read it afterwards.

`/accessibility` (ACC-0005) lists this gap. Closing this follow-up turns that page's test red until the line is dropped.
