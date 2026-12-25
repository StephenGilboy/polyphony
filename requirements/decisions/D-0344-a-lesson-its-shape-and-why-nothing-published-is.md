---
group: "2026-12-13 Repertoire"
---

### D-344 A Lesson: its shape, and why nothing published is edited [DECIDED 2026-12-13 by Stephen (Withdrawal as the one exception to append-only, and the added fields); mechanics PROPOSED; starts from the entry shape the Owner's lessons logs already use]
**Shape.** A Lesson is a closed record checked in `repertoire-core`:

| Field | Rule |
| --- | --- |
| Lesson id | `L-` and ten random base32 characters, assigned when published, never reused, so ids reveal nothing about Lessons a caller can't see (D-352). A Proposal carries a random reference until then. |
| Title | plain text, at most 100 characters |
| What happened | plain text, at most 1,200 characters |
| What we learned | plain text, at most 800 characters; inline code spans allowed, no code blocks |
| Applies when | plain text, at most 300 characters: the kind of work where an agent should read it ("when a merge rule is about to change") |
| Themes | one to three from the Owner's Theme vocabulary (config, D-349) |
| Basis | `measured` (numbers before and after), `observed` (seen, not measured) or `judgement` (an opinion with reasons) |
| Evidence | zero to five items, each either a link to an allowlisted host (config) or one sentence that describes private evidence without identifying it |
| Source label | a project label the Owner chooses (config); never a private repository's real name unless the Owner made it public |
| Dates | the month it happened, the date it was published |
| Audience | `public`, `group`, `person` or `owner` (D-352) |
| Supersedes | zero or more earlier Lesson ids, each with how: `replaces`, `narrows` or `contradicts` |

**Append-only.** A published Lesson's text never changes. A correction is a new Lesson that supersedes the earlier one; the earlier one stays readable, and every answer that returns it says "superseded by L-n" and which way. Every answer also shows the Lesson's age, so a reader can weigh a stale one.
**Withdrawal, the one exception.** A Lesson found to break the shareable rule (D-347) or to cause harm is withdrawn by the Owner: its text is deleted, its id stays as a tombstone with the date and a reason from a closed set (`privacy`, `harmful`, `mistaken`, `duplicate`), and Lessons that superseded or cited it keep their pointers. Nothing else deletes a Lesson.
*Why:* the logs' shape (id, date, title, what happened, what we learned, evidence, theme) works; two fields are added because an agent needs them: **Applies when**, which is how a survey finds a Lesson before the agent knows the words it used, and **Basis**, which says how much to weigh it. Strict append-only can't remove a privacy slip, so Withdrawal deletes the text but keeps the record that something was there.
*Alternatives:* edit in place (a silent change to text agents already acted on); strict append-only with no deletion (a leak stays public for good); a free tag list instead of Themes (search noise, and a place to stuff keywords).
*Amended 2026-12-22 by D-401:* a Theme no longer has to be in a configured vocabulary; a new one is marked and joins the list when its Lesson is published.
*Amended 2026-12-23 by D-412:* a combined Lesson may also hold what it draws on and what speaks for and against its advice.
*Amended 2026-12-23 by D-450:* a Source label no longer has to be in config; a new one is confirmed by its own box in the approval form and is known once its Lesson is published.
*Amended 2026-12-24 by D-451:* an Evidence link's host no longer has to be in config; a new site is confirmed by its own box and is known once a published Lesson links to it.
