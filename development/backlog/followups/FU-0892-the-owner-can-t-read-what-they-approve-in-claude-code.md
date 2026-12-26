---
id: FU-892
picked_up_by: "OVT-0015, or the story that first shows a Proposal on a page of ours"
status: open
---

In Claude Code's terminal the Owner can't read the text that `repertoire.approve` asks them to confirm. Seen on production on 2026-12-22 with Claude Code 2.1.356: the form ended in "+17 more lines". Claude Code shows the first three lines of a form's message, cuts each at the terminal's width, and offers no way to open the rest (https://github.com/anthropics/claude-code/issues/102766, open). A field's title and description are cut to one line too (https://github.com/anthropics/claude-code/issues/115884, open), so moving the text into fields doesn't help. Our three lines go to the framing line, an empty line and the Proposal's reference: none of the proposed text shows.

What still holds: only the stored bytes the form was made from can be published, and nothing is published without the Owner's tick. What doesn't: D-345's boundary, that the Owner confirms the exact text shown. A widening form (`repertoire.audience_set`) has the same gap, and so will any other Motif that confirms text in a form (D-92, D-115). While only the Owner imports, the text is their own. Once agents propose (REP-0004), it isn't.

Recommendation, in two parts:

1. **Now, small: make three lines enough to act on safely.** One Proposal per form. Line 1 says what is being published and to whom, and whether it touches a security control. Line 2 is the title. Line 3 says that the full text is longer than the form shows, and to read it first in `repertoire.proposal`'s own answer. The full text stays below for clients that show it. This doesn't restore the boundary: the Owner still reads the text in one place and ticks in another.
2. **The fix: confirm on a page of our own.** `repertoire.approve` answers with a link (MCP's URL mode, which Claude Code declares) to a page behind the Owner's sign-in. It shows the whole stored text, the warnings and the likely duplicates (FU-883), and the buttons. The model never carries the text, and no client can cut it. It needs a decision, since D-345 has the Owner confirm in their client, and a check that the person on the page is the Subject whose Grant asked. REP-0013's app-only view doesn't cover this: a client without MCP Apps falls back to the form.

Since D-465 an agent's Proposal can't be approved at all until that page exists. So this holds for the Owner's own imports, a changed copy of an agent's text among them.

Until then: approve one Proposal at a time with "Only me", read it back with `repertoire.read`, and only then widen it with `repertoire.audience_set`.
