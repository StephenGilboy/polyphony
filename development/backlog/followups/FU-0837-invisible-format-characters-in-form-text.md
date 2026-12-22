---
id: FU-837
picked_up_by: "A CTR story, with REP's core in the same PR"
status: "open"
---

Invisible format characters (U+200E and U+200F marks, U+061C, U+200B, U+FEFF, U+2028 and U+2029) pass both Counterpoint's `check_form_text` and Repertoire's `link_free`, so a form can show text that reads differently from what is stored (for example a zero-width space inside `www.` defeats the link check). Refuse them in both, changed together so a Proposal Repertoire's import accepts never fails Counterpoint's form check later. Found by CTR-0010 PR 2's code review (non-blocking). 2026-12-22 (REP-0010's plan review): Repertoire's import already refuses these characters (seven tried in a title, each `RefusedCharacter`), so what is left is Counterpoint's check and keeping the two in step.
