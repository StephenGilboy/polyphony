---
group: "2026-12-07 Fugue"
---

### D-110 The writing Motif is named Fugue, in a new bounded context, Publishing [DECIDED 2026-12-07 by Stephen (name); mechanics PROPOSED; amends D-22, D-24 and D-31]
The Motif is **Fugue**: Motif id `fugue`, crates `fugue-core` and `fugue-wasm`, Worker `motif-fugue`, epic FUG. It is a new bounded context, **Publishing**, whose words are Post, Note, Block, Prompt, Poll, Response, Reaction, Vote, Disposition, Feature, Feed cursor and Content licence (`GLOSSARY.md`). Publishing is a boundary context (D-35): strangers write to it, and some of what they write may later be shown to every Visitor, so every Publishing story carries attacker scenarios. The backlog lint's context lists gain `Publishing`.
Its rules are dense enough for a Rust core (D-24): the Block model and its checks, Response validation, limits and their keys, duplicate normalisation, flood mode and the global cap, the moderation Disposition policy, muting, the featuring rule, Reaction and Vote counting, the Post index and Post version acceptance rule, the Feed cursor and retention are pure functions in `fugue-core`. The Worker only reads, calls them and writes.
*Why:* in a fugue one voice states a subject and the other voices answer and develop it. Stephen states a subject; readers' agents answer; he chooses which answers are heard. It keeps the music theme (D-22).
*Alternatives considered:* Descant (a voice above the melody) and Libretto (the words of an opera); Stephen chose Fugue on 2026-12-07.
