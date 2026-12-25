---
id: FU-1016
status: "open"
---

One `repertoire.search` answer holds up to eight Lessons in full. With all eight at their length caps it came to about 60,000 characters or more, depending on the text (REP-0006 PR 2 and its review, measured on the built Worker's own code). Claude Code 2.1.357 gives its model only a short preview of an MCP answer over 50,000 characters, so an agent would miss most of such an answer. Today's Lessons are far shorter, so nobody meets this yet.

Decide between a cap on the whole answer that names the Lessons left out, shorter hits that `repertoire.read` completes, and leaving it. REP-0006's harness refuses any answer over 40,000 characters, so its cases don't hit this.

Done when the largest possible answer is under what common clients pass on whole, or the choice to leave it is written down.
