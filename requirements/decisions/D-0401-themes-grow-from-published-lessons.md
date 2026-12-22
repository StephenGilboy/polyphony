---
group: "2026-12-22 Repertoire Themes (REP-0014)"
---

### D-401 Themes grow from published Lessons [DECIDED 2026-12-22 by Stephen (no ready-made list; a new Theme joins when its Lesson is published; security Themes stay fixed); mechanics PROPOSED; amends D-344, D-345 and D-349]
- **The list.** A Lesson has one to three Themes, each at most three words. The list is the Themes on published Lessons, as far as the caller may see them, plus any starting Themes and the security Themes in config. Starting Themes may be empty.
- **A new Theme.** A Theme not on the list is allowed on a Proposal and goes through both nets. The Owner's form marks it as new, with close ones, and it joins the list only when the Owner publishes that Lesson.
- **Lists still show no proposed text (D-345).** `repertoire.proposals` names known Themes only and counts new ones.
- **The safety check stays fixed.** `security_themes` is config. A Theme that names a security control, or holds every word of a security Theme, also without its hyphens or with words added, sets the security flag. Some respellings and every synonym get past this; the wording check and the Owner's reading remain.
*Why:* a ready-made list assumes the lessons are known in advance; until the Owner edits it, a Lesson on a new topic is filed wrongly or refused. D-344 chose a fixed list over free tags because of search noise and keyword stuffing: close spellings are marked before the Owner approves, and a Theme is at most three words, checked, and outside the search index until published.
*Alternatives:* the fixed list (D-344); free tags with no mark (its search noise and keyword stuffing); agents adding Themes without the Owner; a separate Themes table (a second source of truth beside the Lessons).
