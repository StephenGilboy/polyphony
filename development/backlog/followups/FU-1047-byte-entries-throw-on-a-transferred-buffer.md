---
id: FU-1047
picked_up_by: "A fix before KIT-0004, which calls `checkRelease` first"
status: "open"
---

KIT-0001, found in the review of PR 4 (#689): the entries of `edge/packages/counterpoint` that take bytes throw a `TypeError` for an array whose buffer was transferred away, where the package's README says nothing throws. `subjectIdFromDigest` does it on `main`, and `checkRelease` from #689. So do a `Uint8Array` whose buffer was shrunk, a `Proxy` of one, and `Object.create(Uint8Array.prototype)`: each passes `instanceof`, and then the copy or the read of its length fails. It fails closed, and no Release file's author can cause it, only the calling code. Every entry that takes bytes should take its copy in one shared helper that answers `MalformedInput`, with a test for each of these four.

The same fix corrects the comment on `Release` in `crates/counterpoint/src/release.rs`, so that its exported schema can't be taken for the file's own: `release.schema.json` describes the judge's answer, not `release.json`, and is looser than the rules, so fitting it proves nothing.
