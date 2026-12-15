---
group: "2026-12-15 Merge and local gate speed"
---

### D-362 Agents check locally what the change affects, with main's rules; main runs everything [PROPOSED 2026-12-15; written by PLAT-0017; asked for by Stephen 2026-12-15; extends D-270 to local runs; replaces the full-local-gate rule of Dec 9 in AGENTS.md step 5]
- Before pushing, an agent runs `development/scripts/local-gate.sh`, which plans the run with `main`'s copy of `affected.py` against the merge base with `main`, exactly as pull request CI does. `--full` runs everything; a plan that can't be made runs everything and says why.
- Agents still push only when the local run is green; CI is still not a test runner.
- A full run is still required before a production deploy: nightly on `main`, and on the deployed commit after the Owner's production approval (D-363; until D-363, every push to `main` ran everything). It is the backstop: `main`'s `affected.py` still reads the branch's own `Cargo.toml` metadata and package files, so a branch that drops a crate's `edge-package` mapping could narrow its own plan, locally as in pull request CI; the full run checks everything regardless.
*Why:* the full local gate took about 31 to 40 minutes per PR in an agent session, paid once per PR of a chain, while pull request CI already checks only what a change affects and `main` catches the rest.
*Guard:* two escapes (a red `main` run, red again on re-run, from a change whose affected-only local run was green) in 14 days send the escaped paths back to full local runs and file a follow-up on `affected.py`.
*Alternatives:* keep the full local gate (the cost above); skip the local gate and use pull request CI (the Dec 9 problem).
