---
group: "2026-12-12 Review evidence (PLAT-0014)"
---

### D-322 A new skip, ignore or only marker in a test file fails `review-map` [PROPOSED 2026-12-12; written by PLAT-0014; makes AGENTS.md's "never skip a test" mechanical]
Markers are matched only in test files and through test APIs (`#[ignore]`, `#[cfg(any())]` on a test, `it.skip(`, `test.skip(`, `describe.skip(`, `.only(`, `.todo(`, `xit(`, `xdescribe(`, a skipped shell suite). Every other weakened-test finding (a deleted test, net assertions lost, a new lint allow) is listed, not failed. `review-map` is not a GitHub-required check, but the merge lane waits for every check (`merge_rules.check_ci`), so it gates lane merges.
*Why:* the rule already exists and costs nothing to check; line heuristics for the rest misfire too often to gate on.
