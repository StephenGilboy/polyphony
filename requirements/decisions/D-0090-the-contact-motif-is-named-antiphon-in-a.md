---
group: "2026-12-07 Antiphon"
---

### D-90 The contact Motif is named Antiphon, in a new bounded context, Contact [DECIDED 2026-12-07 by Stephen (name); mechanics PROPOSED; amends D-22, D-24 and D-31]
The Motif is **Antiphon**: Motif id `antiphon`, crates `antiphon-core` and `antiphon-wasm`, Worker `motif-antiphon`, epic ANT. It is a new bounded context, **Contact**, whose words are Message, Intake, Triage, Category, Tag, Priority, Notification, Digest, Known sender and Blocked sender (`GLOSSARY.md`). Contact is a boundary context (D-35): it is the first place a stranger's free text is stored and later read by the Owner, so every Contact story carries attacker scenarios. The backlog lint's context lists gain `Contact`.
Like Arpeggio, its rules are dense enough for a Rust core (D-24): Message validation, the intake checklist, the priority policy and its caps, the notification plan, flood mode and retention are pure functions in `antiphon-core`.
*Why:* an antiphon is a call and its response, sung by two sides in turn; a visitor calls, Stephen responds. It keeps the music theme (D-22) and says what the Motif is for without naming a use.
*Alternatives considered:* Cue (the signal that tells a player it's their turn) and Refrain; Stephen chose Antiphon on 2026-12-07.
