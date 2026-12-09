# Runbook: staging found reachable without Access

Staging must admit only the Owner and CI (D-46, INFRA-0005). This page is for when a request without an Access identity gets an answer from a staging Worker.

## How you notice

- The weekly drift check fails, for example on an Access application that admits any valid service token or covers the staging host.
- The OQ-14 probe kit, a live check, or a person reaches staging without signing in to Access.

## First five minutes

1. Confirm it from a private browser window with no Access session, and note the URL and the answer (status and headers only, never a body with data).
2. Staging holds test data only, but treat any token it issued as exposed.
3. Agents: report what you saw; don't try more requests than it takes to confirm.

## Contain

- Owner: read what the account holds now and how it differs from the code.

  ```sh
  development/scripts/infra/infra-plan.sh staging --drift
  ```

- Owner: if an Access application or policy was changed outside OpenTofu, put it back by re-running staging's apply from `main` ([deploying](../deploy.md)). In an emergency, fix it by hand in Cloudflare's Access settings first, then open the PR that matches.
- If a service token leaked, rotate it with `development/scripts/infra/access-rotate.sh` and `--leaked` ([staging behind Access](../staging-access.md#a-leaked-secret)).

## Recover

- The drift check passes again, and a request without Access headers is refused.
- Until FU-152 is done, Access is the only guard: no staging Worker checks the Access token itself yet (Echo, for one, doesn't). So count everything a staging Worker served while the gap was open as reachable, not only what you saw. FU-152 adds that check to each Worker; once it has, a Worker that answers without it is a bug to fix with a test.

## Tell people

Internal unless production data was reachable through it; then follow [personal data exposed](personal-data-exposed.md).

## Follow up

- How did the gap open: a change outside OpenTofu, or a rule the drift check doesn't cover? Add the missing rule to the check in a PR.
- Add a row to `development/threat-model.md` if it is a new path.
