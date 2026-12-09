# Runbook: a dependency has a published advisory

A crate or npm package in a tracked lockfile has a published advisory (RustSec, or npm's advisory database). The gate's `advisories` step fails on every advisory kind, for every tracked lockfile (D-185).

## How you notice

- The `advisories` gate step fails, on a pull request or on `main`, naming the package, the version and the advisory id.
- Dependabot opens a security update PR, or GitHub shows a Dependabot alert.

## First five minutes

1. Read the advisory: what is affected, whether Polyphony uses that code path, and the fixed version.
2. If the vulnerable code runs in a deployed Worker on a path strangers can reach, treat it as urgent and say so to the Owner.
3. Check the data is fresh: the `tools` step fetches it, and data older than its window fails on its own.

  ```sh
  development/scripts/check.sh --only tools --only advisories
  ```

## Contain

- The usual fix is the update: take Dependabot's PR, or bump the version in a PR of your own, and let the gate pass.
- If no fixed version exists and the code path isn't reachable, add an exception to `development/scripts/advisories/ignores.toml` with the reason and an expiry at most 90 days ahead; Stephen reviews it as a code owner (D-185).
- If it is reachable and unfixed, the Owner decides whether to disable the Motif that uses it until a fix exists.

## Recover

- The `advisories` step passes on `main`, and the deploy carries the new version to staging, then to production on Stephen's approval ([deploying](../deploy.md)).
- An exception is removed as soon as a fixed version is out; an expired one fails the gate anyway.

## Tell people

If the deployed site was vulnerable in a way someone could have used, it is a vulnerability in Polyphony: publish a GitHub security advisory with the fix ([a security report](security-report.md)). Otherwise nothing to announce.

## Follow up

- If the package was a poor choice (unmaintained, too much surface), file a follow-up to replace it.
- A malicious release with no advisory yet gets through this step; FU-300 tracks a minimum release age.
