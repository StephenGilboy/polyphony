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
  `https://github.com/rustsec/advisory-db` only, and `db.fetched`, the
  stamp that says when the step fetched it and at which HEAD;
- `npm/<lockfile path>.json`: for each npm lockfile, the registry's answer to
  `pnpm audit --json` or `npm audit --package-lock-only --json`, asked of
  `https://registry.npmjs.org/` whatever the environment or `.npmrc` says,
  and recorded with the lockfile's sha256 and the time it was asked. The
  record also holds the tool's effective config in the lockfile's directory
  (`pnpm config list --json` or `npm config list --json`), the tool's
  defaults (the same command in an empty directory), and the sha256 of every
  file that can set it (`package.json`, and `.npmrc` and
  `pnpm-workspace.yaml` in the lockfile's directory and each one above).
  The audit and both `config list` runs share one environment
  (`advisories_env` in `lib/tools.sh`): `env -i` with PATH, an empty HOME
  and only the machine's proxy and CA variables (`HTTPS_PROXY`, `NO_PROXY`,
  `NODE_EXTRA_CA_CERTS` and the like), so only tracked files can set the
  config. Every pnpm call also gets `--pm-on-fail=error`, which wins over
  any config file: a `packageManager` or `devEngines` pin to another pnpm
  fails the step, where `pmOnFail: download` would have made `pnpm audit`
  fetch and run that pnpm while `config list` ran this one. So the
  recorded config is the one the audit used.

The `advisories` step (offline, right after `backlog`) then fails on any of:

- an advisory against a resolved version, unless `ignores.toml` sets it aside;
- missing data, a database cloned from elsewhere, a database with no
  fetch stamp or one that changed since its stamp, a record for another
  version of a lockfile, or data fetched over 7 days ago (the stamp, or the
  time the registry was asked) or dated in the future. The bound is on when
  *we* fetched, never on upstream activity: RustSec can go weeks without a
  commit, and that must not turn the gate red. Separately, a database whose
  newest commit is over 45 days old fails, as a frozen mirror. cargo-deny's
  own staleness bound is set to the same 45 days, so it never fails a
  database the gate accepts;
- a lockfile kind it can't audit (`yarn.lock`, `bun.lock`, `bun.lockb`,
  `npm-shrinkwrap.json`, a `Cargo.lock` below the root);
- a dependency from anywhere but crates.io or registry.npmjs.org (git,
  tarball URLs, other registries), as no advisory database would match it;
- checker config a change could use to weaken it: a tracked `deny.toml` or
  `audit.toml` anywhere, or `audit`/`auditConfig` in a `pnpm-workspace.yaml`
  or a `package.json`'s `pnpm` field. The gate builds its own cargo-deny
  config (`advisories.py deny-config`) for every run;
- a tracked registry override, which would make installs resolve from
  another registry while the lockfile and the audit still look clean:
  `registry` or
  `registries` in a `pnpm-workspace.yaml`, or `[source]`, `[registry]` or
  `[registries]` in a `.cargo/config` or `.cargo/config.toml` (one that
  can't be parsed is refused too). Config files are read without a leading
  BOM, as npm and pnpm read them;
- a `pnpm-workspace.yaml` that isn't plain block-style YAML, since the line
  checks above only hold for that: a flow collection, a `?` key, a `<<`
  merge, a tag or a directive at the top level, an anchor or alias, a tab,
  a second document, or a top level that doesn't start at column 0;
- a tracked `.pnpmfile.cjs`, `.pnpmfile.mjs` or `.pnpmfile.js` (hooks can
  resolve packages from anywhere);
- any setting in a tracked `.npmrc` (comments and blank lines are fine):
  pnpm 12.26.0 honours `https-proxy` and `strict-ssl` from `.npmrc` but its
  `config list` doesn't show them, so the effective-config check below
  can't. pnpm settings go in `pnpm-workspace.yaml`;
- a recorded effective config whose `registry` isn't
  `https://registry.npmjs.org/`, or in which any setting outside the short
  allow-list `ALLOWED_SETTINGS` in `advisories.py` differs from the tool's
  defaults, or one recorded for other versions of the config files. The
  allow-list holds only pnpm settings the repo uses that change neither
  where packages come from nor what the audit reports (`packages`,
  `savePrefix`, `pmOnFail`, `strictDepBuilds`, `allowBuilds`,
  `permissions`), each with its reason, and `pmOnFail` only as `error`
  (`ALLOWED_VALUES`); anything else fails closed, so a
  setting that narrows the audit (`omit`, `include`, `production`,
  `workspace`), reroutes it (registries, proxies, `strictSsl`,
  `ca`/`cafile`, `local-address`) or runs code (`pnpmfile`, hooks) is
  refused without being named. This is the second layer behind the line
  checks: it holds whatever spelling or setting a config file uses. A new
  setting the repo needs goes on the allow-list, with its reason, in a
  reviewed change.

Yanked crates fail too, and can't be set aside: `ignores.toml` takes
advisory ids only, so the fix is to move off the yanked version.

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
step fails, saying first `cargo-deny has no release for darwin-x64
(FU-302)`; CI (Linux) runs it.

## Files

- `advisories.py`: the check's core (stdlib Python, run with `-I`); usage in
  its docstring.
- `ignores.toml`: the reviewed exceptions.
- Tests: `development/scripts/tests/advisories/advisories.test.sh` and the
  advisories scenarios in `development/scripts/tests/gate/gate.test.sh`.
