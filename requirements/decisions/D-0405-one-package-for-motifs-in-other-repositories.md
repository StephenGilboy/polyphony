---
group: "2026-12-23 Motif kit (KIT)"
---

### D-405 A Motif in another repository depends on one package, `@polyphony/motif-kit`, published on a GitHub release [PROPOSED 2026-12-23; written by KIT-0001; Stephen approved the direction 2026-12-22; refines D-05; closes OQ-06]
- **One dependency.** The kit holds Counterpoint, the call pipeline every built-in Motif uses, logging, a stand-in Cadence for tests, and the `motif` command. An author never installs Counterpoint alone, so the contract and the code that applies it can't drift apart. This replaces D-05's "depending on a pinned Counterpoint version".
- **The author writes** `motif.json` (what the Motif asks for), `sql/` (its tables, as numbered files that only add), its Tools, and tests. Checking claims, the Scope and the arguments' shape is the kit's, in the order built-in Motifs use, and the author's code can't skip or reorder it.
- **Same rules, same code.** The kit makes no access decision of its own (D-24). `motif check` and the stand-in call the Counterpoint functions Cadence calls.
- **Where it is published.** One tarball on a GitHub release of this repository, tagged `motif-kit-v<version>`, with the starter Motif beside it. Releases here are immutable: neither the tag nor a file can change afterwards. The author's lockfile pins the tarball's hash.
- **npm 12 refuses a dependency from a web address by default** (`allow-remote` is `none`). The starter carries an `.npmrc` with `allow-remote=root`: the kit, which the project itself names, installs, and a package further down that comes from a web address is still refused. Tried with npm 12.2.3 on 2026-12-23.
- **Who publishes.** Only this repository's workflow, from `main`, when the kit's version has no release yet. Raising that version is a PR that waits for Stephen, and his merge is the approval.
- **Licence.** The kit is under D-130's licence, and a Motif's bundle contains part of the kit. That suits the Owner's own Motifs. Other authors are FU-897's question.
*Why:* today a Motif outside the repository can import nothing, and copying the pipeline is what FU-333 set out to end. One package is one thing to pin, update and check.
*Alternatives:* `@polyphony/counterpoint` alone, OQ-06's default (each author rewrites the part that must not be wrong); npm now (a public name, an account and its tokens to guard, for one author); the tarball committed to each Motif's repository (works with npm's defaults, but nobody sees where it came from, and every update is a binary in the diff); a git dependency (npm 12 refuses it too, and it would build Rust on the author's machine); a template repository (a second repository to keep in step, where a file on the same release can't fall behind).
