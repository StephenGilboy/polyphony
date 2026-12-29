---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-416 An approval is for one repository, one version and one fingerprint, and an update that asks for more waits for the Owner [PROPOSED 2026-12-23; written by CTR-0012; builds on D-406]
- **What it binds to.** The Motif id; the repository's number and its owner's number at GitHub, not their names; the version; the SHA-256 of the exact `release.json`, which lists the hash of every other file; and the wait. The Owner code confirms all of these together, once (D-34). The wait is picked on the same form as the code, from the ones offered, and is recorded with the approval.
- **Names can be taken over; numbers can't.** A repository deleted and made again under the same name has another number and is refused. One that was renamed, or moved to another account, keeps its number. Its new name or owner counts as asking for more, because the name is the author's text and the old one can be registered by someone else. The Owner can agree to it with a code, also when there is no newer version.
- **A version's contents can't change.** Once Fermata has recorded a version of an added Motif, the same version with another fingerprint is refused and shown as such, also after the Motif was removed. A look-up that was never approved is forgotten after a day.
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
| another repository name or owner | |

- **Shown, never asked about:** changed files, packages, the kit's version, the Contract version and the file's own format. A changed table file (`sql/`) is listed first, as "changes how its data is kept". Every update changes these, and a question on every update is one nobody reads.
- **Never an update:** another Motif id or repository, the same version (unless only the repository's name or owner is new), an older one, or a pre-release.
- **A name can't pose as Polyphony.** A display name is made of ASCII letters, digits, single spaces and hyphens, so look-alike letters, quotation marks and web addresses can't be in it. It is refused if the whole name, any word in it, or any neighbouring words joined read as the name of Polyphony, one of its parts or a built-in Motif, whatever the case or spacing, and with digits and letter pairs read as the letters they resemble (0 and o; 1, i and l; 3, 4, 5, 7 and 8 as e, a, s, t and b; `rn` and m, `vv` and w, `cl` and d, u and v). The name is also always in quotes with the repository beside it: on every page, on the consent page and in the emails.
- **An author's words can't pass as ours.** They are held to a short list of characters, instead of being cleared of bad ones. A Scope's title and sentence may use ASCII letters, digits, single spaces and `. , ; : ! ? ' ( ) - / & % +`, and a Release file with any other is refused. A Tool's own words need more, so the page shows what is on a slightly longer list of ASCII characters, a double quotation mark as a single one, any white space as one space, and a □ for everything else, and says so. The list has no double mark of any kind. Every piece of author text also stands in a box of its own, headed "The author's words".
- **A new kind of field can't slip past.** The comparison takes the whole Release file apart field by field, so a field added later doesn't compile until someone says which side of the table it is on.
- **A change can't hide in rounding.** Numbers in a Tool's input are compared as the author wrote them, in Rust and from the file's own bytes. A number only spelled another way (`1.5`, `1.50`) therefore asks too.
- **One package version is one entry.** Versions that differ only after a `+` are the same version to npm, so the page shows one entry and names the forms the file lists.
*What it doesn't say:* that the files were built from the source the Owner can read (FU-914).
*Why:* a Tool's words steer the Owner's model, so a changed description is a changed power even when its Scope is the same.
*Alternatives:* bind to the tag (the author can publish it from anywhere) or to the repository's name (it can be bought or registered again); ask on every update (tiring, so nobody reads it); ignore changes to words (a known way to poison a Tool after approval).
