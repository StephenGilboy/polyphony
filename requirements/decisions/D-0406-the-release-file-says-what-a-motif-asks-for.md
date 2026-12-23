---
group: "2026-12-23 Motif kit (KIT)"
---

### D-406 A release of an outside Motif carries one Release file, and Polyphony reads what the Motif asks for only from there [PROPOSED 2026-12-23; written by KIT-0001; Stephen approved the direction 2026-12-22]
- **One static file.** `motif release` writes `release.json`: the Motif id, its display name and version, the kit and Contract versions, the Tool manifest, every Scope the Tools need with its effect and the author's words for it, storage, timers, the addresses it may call, the sites it may link to, the packages inside its bundle, and every other file of the release with its size and SHA-256. The SHA-256 of `release.json` is the release's fingerprint, so approving it approves every byte.
- **Never the running code's word.** Code could answer one thing while it is being looked at and another afterwards. What the Owner approves, and what an update is compared with, is this file. A running Motif whose manifest differs from it is refused (built with hosting).
- **Counterpoint judges it.** One pure function reads the file and gives a checked value or a named problem. `motif check`, and later Fermata and the host, all call it.
- **Read and write are stated and must agree.** An outside Motif's Scopes have no row in Counterpoint's policy table, so the file says whether each one reads or writes. A Tool marked read-only needs a read Scope, any other Tool a write Scope, and every Tool carries the mark. The effect is still the author's claim about their code; the page shows it as what the Tools say they do.
- **What it refuses.** A Motif id that is reserved or that a built-in Motif uses; a Scope or Tool outside the Motif's own id; an address or site that isn't a plain public host name over https; a Motif view; a file outside the fixed layout; and any field it doesn't know.
- **An address is only an address.** Format 1 says where a Motif may send, not what. The approval page must therefore say that the Motif can send anything it knows there.
- **A field exists only once something enforces it.** Request-level rules, secrets and private files are left out of format 1 and join with the part that enforces them, as a higher `format`. A Polyphony that doesn't know a format refuses the file and says that Polyphony needs updating.
*Why:* the approval page and the update check are only as honest as what they read, and an unenforced field is a promise the page would make for nothing.
*Alternatives:* ask the running Motif (tool poisoning); read `motif.json` from the repository (it isn't what was built, and can change after approval); ignore unknown fields (the page would leave out what it didn't understand).
