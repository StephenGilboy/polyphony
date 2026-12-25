---
group: "2026-12-13 Repertoire"
---

### D-349 The Owner's Lessons come from the Owner, not from this repo [PROPOSED 2026-12-13; applies D-104 and the Tonic editing decision of 2026-12-13]
- **Synthetic only in the repo.** The repo ships neutral sample Lessons (`development/samples/repertoire/lessons.json`, marked synthetic), a sample Theme vocabulary and the shareable checklist. `repertoire.import` and `repertoire.approve` refuse anything marked synthetic in a deployed environment; staging holds synthetic Lessons only.
- **No content source.** Lessons live in Repertoire's own D1 and arrive only through `repertoire.propose` or `repertoire.import` and the Owner's Approval, the same pattern as Tonic's Owner editing Tools: no private content repository and no publish job. Backups follow OPS-0005.
- **Config, never code:** the Theme vocabulary, project labels, the Evidence host allowlist, the private-term list, caps, the Shelf expiry and the content licence. The licence is required config (D-104, D-119); every Lesson an answer returns carries it and the Source line.
- **Seeding.** This project's existing lessons log is converted into Proposals outside this repo, put through the shareable check and a privacy pass, then loaded with `repertoire.import`. Each of the Owner's other projects seeds itself: its own coordinator proposes that project's existing lessons through its Agent Grant once Repertoire is live (Stephen, 2026-12-13). Every one is still approved by its exact text (REP-0010). Nothing from any log is committed here.
*Why:* a self-hoster gets an empty library and their own vocabulary; the Owner's lessons and the Owner's private terms never enter public history.
*Alternatives:* a private content repository with signed versions (D-48's old pattern, dropped for Tonic on 2026-12-13 for the same reasons); seeding production from a committed file (personal content in public history).
*Amended 2026-12-22 by D-401:* the config holds optional starting Themes and the fixed security Themes, not the whole vocabulary.
*Amended 2026-12-23 by D-450:* the config's project labels are optional starting labels.
*Amended 2026-12-24 by D-451:* the config's Evidence hosts are optional starting sites, and the Shelf expiry and three curation numbers are in code.
