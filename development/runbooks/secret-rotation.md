# Runbook: rotating secrets

How each secret is replaced. This page covers staging's state passphrase and read-only state credential (OPS-0009). The full inventory, with the rest of the secrets and a schedule, is OPS-0007's to add here; until then, tokens and environment secrets are rotated with `bootstrap.sh --rotate <name>` ([the bootstrap](bootstrap.md#rotating)), and the Access service tokens as in [staging behind Access](staging-access.md).

Every step here is the Owner's (D-20, D-47). Agents never run it.

## Staging's state passphrase and read-only state credential

Staging's OpenTofu state is encrypted with staging's passphrase (INFRA-0002), and read by the read-only state credential (an R2 token, `polyphony-tfstate-staging-readonly`). You need both in your password store to run `access-token.sh agent` and `owner` ([staging behind Access](staging-access.md)). GitHub can't show a secret again, so if you didn't keep them, or either was seen anywhere outside your password store, rotate both with one command (D-317):

Owner: from an up-to-date clone of main, with `gh` signed in and your bootstrap config:

```sh
development/scripts/bootstrap/bootstrap.sh --config ~/polyphony-bootstrap.json --rotate staging-state
```

### Before you run it

- The pinned tofu must be on this machine: run `development/scripts/check.sh --only tools` once. The rotation reads staging's state locally with it, to check the new pair before anything moves to it.
- No staging deploy may be running or queued: the rotation runs in the same `deploy-staging` queue, and the command refuses until it is empty.
- The command checks all of this first and lists every gap at once, changing nothing.

### What it does

1. Rolls the read-only state credential (same key id, a new secret: the old value stops working at once), writes it to `staging-live` and `drift`, checks it reads only staging's state, and shows it once as three lines: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and staging's state endpoint, `AWS_ENDPOINT_URL_S3`. Store all three then.
2. Makes a new passphrase, writes it to `staging` as `TF_STATE_PASSPHRASE_NEXT`, and shows it once. Store it then, as staging's `TF_VAR_state_passphrase`.
3. Runs the `state-rotate.yml` job on staging, which re-encrypts the state under the new passphrase. The job refuses, with nothing changed, unless staging's plan is clean first; its last line says what it did.
4. Reads the state here with the new pair. Only if that works, it writes the new passphrase to `staging-live`, then `drift`, then `staging` last, and deletes `TF_STATE_PASSPHRASE_NEXT` and the mode variable.
5. Starts `drift.yml` and `deploy.yml`. The deploy runs on to the production approval: leave that waiting.

Then, with the two values you stored, read the Access pairs ([staging behind Access](staging-access.md)): `access-token.sh agent` for the agents' cloud environment, `access-token.sh owner` for your MCP client. The pair shown before the rotation reads nothing from then on.

### If it stops part-way

Run the same command again. It sees the rotation in progress, asks (hidden) for the credential and passphrase it showed you, and carries on from where it stopped: it never shows a value again and never makes a second passphrase. Every stop leaves a passphrase in GitHub that reads the state.

If you didn't store the new passphrase, or want to undo the rotation:

Owner: run the abort, which re-encrypts the state under the old passphrase and deletes the next one:

```sh
development/scripts/bootstrap/bootstrap.sh --config ~/polyphony-bootstrap.json --rotate staging-state --abort
```

The abort deletes nothing unless its job finished. If it says the rotation had already finished, staging holds the new passphrase: run a fresh rotation if you don't hold it. If it says `staging-live` or `drift` already held the new passphrase, run a fresh rotation now, so one passphrase is everywhere. A fresh rotation is always safe once no rotation is in progress.

### Staging's TOTP

A state rotation leaves staging's Owner TOTP secret alone: it is the bootstrap's, random and shown once, and no longer derived from staging's passphrase (FER-0012, D-374). Your staging authenticator entry and staging's backup codes (Fermata's, D-355) keep working. To replace staging's TOTP secret on purpose, run `bootstrap.sh --rotate owner-totp-staging` ([bootstrap runbook](bootstrap.md)). The rotation job's log names every secret the next deploy puts again (staging's claims pair, FU-605).

## Production's and the shared root's passphrases

Not yet: the bootstrap refuses to rotate them (FU-272). If one leaks, follow [a state passphrase lost or leaked](incidents/tofu-state-passphrase-lost-or-leaked.md).

## Fermata's Owner TOTP seal key

**Don't rotate `OWNER_TOTP_KEY` like other random secrets.** It is Fermata's AES-256-GCM key for the Owner's re-enrolled TOTP secret (D-374, FER-0012), made once by the deploy (`random32` in `development/scripts/deploy/secrets.json`) and never shown. It is the only key that opens the Live Authenticator enrolment. If it is deleted or replaced while an enrolment is Live, that secret can't be read, and Fermata fails closed and refuses every Private scope. It never falls back to the bootstrap's secret. Only the bootstrap reset recovers (`bootstrap.sh --rotate owner-totp`, or `owner-totp-staging`, then that environment's deploy; [the bootstrap](bootstrap.md#the-owners-authenticator-re-enrol-first-reset-last-fer-0012-d-374)).

If it may have leaked: on its own it opens nothing, because the sealed secret is in Fermata's D1, which the key's holder would also need. Re-enrol on the Grants page (a new secret, sealed afresh) and treat the D1 copy as exposed only if D1 or a backup of it leaked too. There is no planned rotation of this key: changing it safely needs a step that re-seals the Live enrolment under the new key, which doesn't exist.

## The Backblaze keys

`development/scripts/backup/outside-store.sh --rotate`, then a deploy of each environment: [the steps](restore.md#the-copy-at-backblaze). GitHub's secrets can't be edited one by one, because each key belongs to the bucket it was made for.

## The recovery keys and the backup signing root

Not yet: `--rotate` refuses them until a later part of OPS-0005. They are described in [the bootstrap runbook](bootstrap.md#the-recovery-keys).
