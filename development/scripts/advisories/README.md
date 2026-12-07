# Dependency advisories (PLAT-0007, D-185)

The gate's `advisories` step fails when any tracked lockfile resolves a
dependency with a published advisory.

- **Rust:** `Cargo.lock` against the RustSec database, with cargo-deny
  0.22.3 (pinned in `development/scripts/lib/tools.table`). Every advisory
  kind fails: vulnerability, unsound, unmaintained, and yanked crates, for
  every crate in the graph.
- **TypeScript:** every tracked `pnpm-lock.yaml` and `package-lock.json`
  against the npm registry's audit answer (GitHub's advisory database).
  Every severity fails.

## How it runs

The `tools` step (network) fetches the data into `target/advisories/`:

- `db/advisory-db-*`: the RustSec database, cloned by cargo-deny from
  `https://github.com/rustsec/advisory-db` only;
- `npm/<lockfile path>.json`: for each npm lockfile, the registry's answer to
  `pnpm audit --json` or `npm audit --package-lock-only --json`, asked of
  `https://registry.npmjs.org/` whatever the environment or `.npmrc` says,
  and recorded with the lockfile's sha256 and the time it was asked.

The `advisories` step (offline, right after `backlog`) then fails on any of:

- an advisory against a resolved version, unless `ignores.toml` sets it aside;
- missing data, a database cloned from elsewhere, a record for another
  version of a lockfile, or data over 7 days old (the RustSec database's
  newest commit, or the time the registry was asked). cargo-deny's own
  7-day bound stays on as a second layer, but it measures the newer of the
  clone's `.git/HEAD` mtime and its newest commit, so the gate checks the
  commit date itself;
- a lockfile kind it can't audit (`yarn.lock`, `bun.lock`, `bun.lockb`,
  `npm-shrinkwrap.json`, a `Cargo.lock` below the root);
- a dependency from anywhere but crates.io or registry.npmjs.org (git,
  tarball URLs, other registries), as no advisory database would match it;
- checker config a change could use to weaken it: a tracked `deny.toml` or
  `audit.toml` anywhere, or `audit`/`auditConfig` in a `pnpm-workspace.yaml`
  or a `package.json`'s `pnpm` field. The gate builds its own cargo-deny
  config (`advisories.py deny-config`) for every run.

If it says the data is missing or stale, run `development/scripts/check.sh
--only tools` (that needs the network) and run the step again.

## Setting an advisory aside

Only in `ignores.toml`, which is code-owned, so every entry is reviewed. Each
entry has the advisory id, the ecosystem, the reason, the date added and an
expiry at most 90 days later. An expired entry fails the gate even if the
advisory still applies; so does an entry that matches no advisory. Prefer
fixing the dependency.

## Platforms

cargo-deny publishes no x86_64 macOS build after the 0.19 series, so on an
Intel Mac the `tools` step skips the RustSec database and the `advisories`
step fails; CI (Linux) runs it.

## Files

- `advisories.py`: the check's core (stdlib Python, run with `-I`); usage in
  its docstring.
- `ignores.toml`: the reviewed exceptions.
- Tests: `development/scripts/tests/advisories/advisories.test.sh` and the
  advisories scenarios in `development/scripts/tests/gate/gate.test.sh`.
