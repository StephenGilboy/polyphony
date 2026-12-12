# Runbook: a Cloudflare or GitHub token leaked

Covers the four Cloudflare API tokens the bootstrap mints, the Access service tokens, the state credentials, and the GitHub tokens (the agents' token and `GH_SETTINGS_READ_TOKEN`). The Access service tokens have their own steps in [staging behind Access](../staging-access.md#a-leaked-secret).

## How you notice

- GitHub secret scanning or push protection flags a commit, or the `secrets` gate step (gitleaks) fails on a branch.
- Owner: Cloudflare's dashboard shows a token as Exposed or disabled: a Cloudflare token found by GitHub's secret scanning is deactivated at once, and a disabled token must be rolled, not re-enabled.
- A deploy or drift run fails with HTTP 401 or HTTP 403 for a token that worked yesterday, or the audit log shows changes nobody made.

## First five minutes

1. Don't delete the commit, close the PR or force-push to hide it: rotate first, clean later. Assume the value was copied.
2. Note which token, where it showed up, and when. Agents: write this down for the Owner and stop; the rotation is his.
3. If the token could reach Fermata's or Cadence's secrets or production, treat it as a Lockdown case: see [a leaked Grant or Owner token](leaked-grant-or-owner-token.md).

## Contain

- Owner: roll a Cloudflare API token, or rewrite an environment secret, with the bootstrap. Rolling keeps the token's permissions and invalidates the old secret at once.

  ```sh
  development/scripts/bootstrap/bootstrap.sh --rotate polyphony-deploy-staging
  ```

- Owner: for a GitHub token, revoke it in GitHub's token settings, create a new one with the same permissions and an expiry ([the bootstrap](../bootstrap.md), "Before the first run"), and run the bootstrap again with it.
- Owner: a state credential (an R2 token for a state bucket) is replaced through the state bootstrap; staging's read-only one with its passphrase, by `development/scripts/bootstrap/bootstrap.sh --rotate staging-state`; the rotation steps are in `development/runbooks/secret-rotation.md`.

## Recover

- Run the drift check and a deploy; both must pass with the new token. A failed run means a secret was missed.
- Owner: read the Cloudflare audit log and GitHub's security log for the time the token was loose, and undo anything nobody made through a PR.
- Clean history only if the value is still useful to someone (it was rotated, so usually it isn't); never rewrite `main`.

## Tell people

A token leak with no sign of use is internal: no announcement. If it was used against production, the Owner decides case by case whether and how to tell people (D-190); a vulnerability that caused it goes in a GitHub security advisory ([a security report](security-report.md)).

## Follow up

- How did it leak? Add the pattern to gitleaks' rules if the scan missed it, and file a follow-up for the gap.
- If the token held more than its job needed, narrow it in the bootstrap's token lists in a PR.
