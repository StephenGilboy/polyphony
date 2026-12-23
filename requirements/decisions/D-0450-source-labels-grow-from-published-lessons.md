---
group: "2026-12-23 Repertoire Source labels (REP-0020)"
---

### D-450 Source labels grow from published Lessons [DECIDED 2026-12-23 by Stephen (a new label joins when its Lesson is published, as Themes do); mechanics PROPOSED; amends D-344, D-345 and D-349]
- **Known labels.** The Source labels on published Lessons, as far as the caller may see them, plus any starting labels in config. Starting labels may be empty. The list is worked out on each call and never stored.
- **A new label.** A label that isn't known is allowed on a Proposal. It has a plain, short shape and goes through both nets. One that differs from a known label only by capitals, spaces or marks is refused, when proposed and again when published.
- **The Owner confirms the name.** D-344's rule stays: never a private repository's real name unless the Owner made it public. The approval form has a separate box for a new label, and the core refuses to publish without it. It is also needed to make public a label that no public Lesson shows yet.
- **Lists still show no proposed text (D-345).** `repertoire.proposals` and `repertoire.import` say that a label is new and never repeat it.
- **Safety checks stay in the deployed config.** Private terms and security Themes don't follow this pattern.
*Why:* a new project's first Lesson needed a secret changed and a deploy, only to add a name the Owner confirms again when publishing. The label is a public name, not a secret, and the Owner already reads the exact text.
*Alternatives:* an Owner Tool that adds labels (a second approval for the same name, and a stored list beside the Lessons); no separate box (the name could go public unread, since some clients show three lines of a form); the fixed list (D-344).
