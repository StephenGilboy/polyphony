---
id: FU-767
picked_up_by: "The next story that changes edge/packages/antiphon (or a fix(FU-767) PR)"
status: "open"
---

ANT-0002 PR 4 (#324) code review's three non-blocking notes, filed together (ANT-0003 builder, 2026-12-18):
1. `edge/packages/antiphon/src/api.ts` `modelWire`: `Object.keys` counts a key whose value is `undefined`, which `JSON.stringify` then drops, so `{output, not_run: undefined}` is not `InvalidWire` as the comment says (it fails closed: nothing is copied in). Count only keys whose value isn't `undefined`, with a test for both wires.
2. ANT-0002's PR notes say "New dependencies: None"; the package gained two dev dependencies (`wrangler` at the repo's exact pin and `@polyphony/counterpoint` as a workspace link). Say so in the next notes that touch the package; the merged squash message stays as it is.
3. `edge/packages/antiphon/test/node/bundle.test.ts`: the raw-fixture build test accepts any error that mentions `antiphon/wasm`, which wrangler prints for most failures of that file. Match the resolver's own refusal (as `acceptance.test.ts` pins the rule in workerd), and do the same in Fugue's copy of the test.
