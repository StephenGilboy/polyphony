---
id: KIT-0003
context: Motif
epic: KIT
title: The Motif kit - write and test a Motif outside this repository with one package
type: security
wave: null   # after KIT-0001 and KIT-0002
branch: story/KIT-0003-motif-kit
model_tier: top
paths:
  - edge/packages/motif-kit/**
  - edge/packages/motif/**
  - edge/pnpm-lock.yaml
  - development/scripts/check.sh
  - development/scripts/affected.py
  - development/scripts/tests/**
  - development/threat-model.md
  - .github/dependabot.yml
  - GLOSSARY.md
depends_on: [KIT-0001, KIT-0002, CTR-0011]
decisions: [D-04, D-24, D-30, D-130, D-405, D-406]
blocked_by_oq: []
acceptance:
  - "Given the starter Motif copied to an empty folder outside the repository, when the packed kit is installed there with npm and its tests run, then they pass with no other file of ours and no install script"
  - "an author writes motif.json, sql files and a list of Tools, and the kit makes the Worker"
  - "a Tool gets its checked arguments, the time, its database, and a fetch that reaches only the addresses in motif.json"
  - "the stand-in Cadence lists and calls Tools under the Scopes a test names, applies the sql files in order, and runs a timer when told to"
  - "Given a Motif with no Tools yet, when its tests run, then the kit says so and names the file to add one in"
  - "Given a mistake in motif.json, when the tests start, then they stop with Counterpoint's reason"
security:
  - "Given claims that are forged, expired, for another Motif or for another call, when the kit's Worker gets them, then the author's code doesn't run"
  - "Given a test that grants only the read Scope, when it calls a write Tool, then it is refused by the rule Cadence uses"
  - "Given a Motif that fetches an address it didn't declare, or is redirected to one, when it runs in the stand-in, then the request is refused and the test can see it"
  - "Given the stand-in, when it starts, then it makes a new signing key for that run, and a Motif in any environment but local refuses what it signs"
  - "Given the packed kit, when its contents are listed, then they hold only the files on its list: no key, fixture, source map path or file of another package"
tasks:
  - "PR 1: the package, motif() and the starter; packed and installed with npm outside the workspace, in the gate"
  - "PR 2: the stand-in Cadence: Tools, Scopes and the database"
  - "PR 3: the stand-in's addresses and timers"
---

## Intent
A Motif in its own repository should be as easy to write and test as one in ours, and as safe, without its author knowing how claims work. This is the story that makes phase 1's promise true: only the package, and the tests pass.

## Interface
```ts
import { motif, text } from "@polyphony/motif-kit";
export default motif({ tools: [{
  name: "garden.due", description: "What needs water.",
  input_schema: { type: "object", properties: {}, additionalProperties: false },
  required_scope: "garden:read",
  annotations: { readOnlyHint: true },
  async run(_args, { sql }) { return text((await sql.first("…")).plant); },
}] });
```
Tests import the stand-in from `@polyphony/motif-kit/testing`.

## Notes
- The sample is a made-up Motif, `garden`. No real private Motif is named or described anywhere in this repository.
- The stand-in decides nothing itself. Listing, Scopes and claims are Counterpoint's functions, the ones Cadence calls.
- The 2026-12-22 trial packed a rough kit of about 340 KB that installed with plain npm. Starting points, not code to copy: the storage wrapper and the address check on branch `claude/project-thread-ug8ml9`.
- The fetch that enforces an address also refuses a path with an encoded slash, backslash or dot segment (`/v1/..%2fadmin`), since some servers decode it (KIT-0001's plan review).
- The packed kit's own dependencies are exact versions from the npm registry. A dependency from a web address below it would be refused by npm 12 (D-405).
- Every gate step after `fetch` has no network. The kit's registry packages are fetched there, and the proof installs from that cache offline.
- The proof runs in the gate only when the kit, or a package inside it, changes.
- The kit tells the shared pipeline that a Motif serves `local`, `staging` and `production`. An author doesn't choose: where an installed Motif runs is the Owner's decision, made at approval, and hosting tells it which environment it is in.

## Out of scope
The `motif` command (KIT-0004, KIT-0006). Publishing (KIT-0005). Secrets, private files and request-level rules. Forms to the person (CTR-0010) until a Motif needs one. Panels (FU-898).
