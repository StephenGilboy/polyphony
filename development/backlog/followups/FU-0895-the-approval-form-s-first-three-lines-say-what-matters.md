---
id: FU-895
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Claude Code shows three lines of a form's message and cuts each at the terminal's width (FU-892). Those of `repertoire.approve`'s form went to a framing line, an empty line and a reference, so the Owner saw nothing about what they were approving, and a form could hold ten Proposals. This is the small first part of FU-892: one Proposal per form, and three lines that say who may read it, whether it is a security change, its title, and where to read all of it before ticking. The widening form gets the same lines. It doesn't restore D-345's boundary in Claude Code, since the Owner still reads the text in one place and ticks in another: that needs the page FU-892 recommends, and FU-892 stays open for it.
