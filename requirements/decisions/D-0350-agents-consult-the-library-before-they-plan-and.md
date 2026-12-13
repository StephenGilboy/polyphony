---
group: "2026-12-13 Repertoire"
---

### D-350 Agents consult the library before they plan and propose what they learned after [PROPOSED 2026-12-13; amends the story process in AGENTS.md once REP-0009 lands]
- **Survey.** The Implementer searches the library with the story's Themes and the words of its Intent, reads the top results (at most five) and anything that supersedes them.
- **Plan.** The plan gains a **Lessons consulted** section: each Lesson id and one line on whether it applies and how. "None found" is a valid answer. A Lesson is evidence; a Sketch is weaker evidence, unreviewed; decisions and the story's Intent outrank both.
- **Plan review.** The Plan reviewer checks the section exists, that no step follows a Lesson or Sketch as an order (a copied command needs its own reason), and that a conflict between a Lesson and a decision is raised as an FU rather than silently resolved either way.
- **During the build.** Agents may keep Sketches on the project's Shelf.
- **End of the story.** The PR notes gain **Proposed lessons**: zero to two, drawn from Surprises and What slowed me down, in the Lesson shape. The code Reviewer checks them against the shareable checklist (D-347). After merge the orchestrator proposes them with `repertoire.propose`. Zero is a fine answer; noise is the failure to avoid.
- **Weekly.** The Owner works through open Proposals in the same sitting as the weekly "what slowed me down" rollup.
- **Until Repertoire is live,** nothing changes: the process change lands with REP-0009, after Repertoire is on production and the Agent Grant works.
- **Other projects** follow the same steps through their own Agent Grant. That is how one project's fix becomes another project's default.
*Why:* a library nobody consults is a log; consulting at survey and plan is when a Lesson can still change the approach, and proposing at the end of a story is when the evidence is fresh.
*Alternatives:* proposing during the build (premature, and noisy); consulting only at review (too late to change the plan); requiring a Lesson per story (pads the library).
