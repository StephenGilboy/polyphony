---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-416 An approval is for one repository, one version and one fingerprint, and an update that asks for more waits for the Owner [PROPOSED 2026-12-23; written by CTR-0012; builds on D-406]
- **What it binds to.** The Motif id; the repository's number and its owner's number at GitHub, not their names; the version; the SHA-256 of the exact `release.json`, which lists the hash of every other file; and the wait. The Owner code confirms all of these together, once (D-34).
- **Names can be taken over; numbers can't.** A repository deleted and made again under the same name has another number and is refused. One moved to another account keeps its number and has a new owner, which counts as asking for more.
- **A version's contents can't change.** Once Fermata has seen a version, the same version with another fingerprint is refused and shown as such.
- **Compared with what is approved now**, and compared again at the moment it would install.

| A version asks for more when it has | It doesn't when it only |
| --- | --- |
| a new address, or a broader one | drops or narrows an address |
| a new site to link to | drops one |
| a new kind of storage | drops one |
| a new timer, or one that runs more often | drops one, or runs less often |
| a new Scope, or any change to a Scope's effect or words | drops a Scope |
| a new Tool, or any change to a Tool's definition: name, words, input, Scope, hints | drops a Tool |
| another display name | |
| another repository owner | |

- **Shown, never asked about:** changed files, packages, and the kit's version. Every update changes these, and a question on every update is one nobody reads.
- **Never an update:** another Motif id or repository, the same version, an older one, or a pre-release.
- **A name can't pose as Polyphony.** A display name that is the name of Polyphony, one of its parts or a built-in Motif is refused, whatever its case, spacing or punctuation. Names that only resemble one can't all be listed, so the name is also always in quotes with the repository beside it: on every page, on the consent page and in the emails.
- **A new kind of field can't slip past.** The comparison takes the whole Release file apart field by field, so a field added later doesn't compile until someone says which side of the table it is on.
*What it doesn't say:* that the files were built from the source the Owner can read (FU-914).
*Why:* a Tool's words steer the Owner's model, so a changed description is a changed power even when its Scope is the same.
*Alternatives:* bind to the tag (the author can publish it from anywhere) or to the repository's name (it can be bought or registered again); ask on every update (tiring, so nobody reads it); ignore changes to words (a known way to poison a Tool after approval).
