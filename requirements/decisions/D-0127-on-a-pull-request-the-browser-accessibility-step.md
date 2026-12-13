---
group: "2026-12-07 Accessibility"
---

### D-127 On a pull request, the browser accessibility step runs only when edge code or its plumbing changed; on main, always [DECIDED 2026-12-08 by Stephen (the pull-request skip); the self-test scope PROPOSED; amends D-121 layer 2, which ran on every pull request, and ACC-0001's defect-fixture line]
- On a pull request, CI's a11y job fetches browsers and runs the `a11y` step only when the change, against the pull request's base, touches `edge/` (pages, views, shared packages, the testkit, the lockfile), `.node-version`, or the gate's own a11y plumbing (`check.sh`, `lib/tools.sh`, `lib/browsers.table`, the pinned pnpm in `lib/bootstrap/`, `.github/workflows/check.yml`). Otherwise it passes, saying why. A base it can't read runs it (fail safe).
- Every push to main runs it in full, as do laptops (no base set), so anything a path rule misses is caught at merge.
- The testkit's self-test runs its clean fixture through every check, and each defect fixture through the registry plus only the checks its defect belongs to (axe; the keyboard walk with focus and targets; or layout: reflow, text and motion). Every check is still proven to find its defect, and to find nothing on the clean fixture; what is given up is proof that an unrelated check stays quiet on another check's defect page. ACC-0001's acceptance line says so.
- Layers 1 and 3 are unchanged, and no check or rule is switched off: this decides when layer 2 runs and how the testkit tests itself.
- When a Worker with an `a11y` script renders through WebAssembly built from `crates/`, the a11y job must build it, and `crates/`, `Cargo.toml`, `Cargo.lock` and `rust-toolchain.toml` join the scope in the same story.
*Why:* until Workers register pages, every run only re-tests the testkit on its own fixtures, about seven minutes of runner time on pull requests that can't change what it sees (Rust crates, infra, docs, backlog), and most of that was each defect fixture running the whole mode matrix.
