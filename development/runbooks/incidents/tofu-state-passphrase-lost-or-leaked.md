# Runbook: an OpenTofu state passphrase lost or leaked

Each OpenTofu root (staging, production, shared) keeps its state in R2, encrypted with its own passphrase (INFRA-0002). Staging's passphrase also derives staging's TOTP secret and backup codes (D-170).

## How you notice

- Leaked: the passphrase shows up in a log, a commit or a paste, or the `secrets` gate step or GitHub secret scanning flags it.
- Lost: a plan or apply fails because the state can't be decrypted, and nobody has the passphrase.

## First five minutes

1. Leaked: the passphrase alone opens nothing; it also needs the state bucket's R2 credential. Check whether that credential leaked too ([a leaked Cloudflare or GitHub token](leaked-cloudflare-or-github-token.md)).
2. Lost: stop. Don't run an apply, and don't delete the state: OpenTofu would plan to recreate everything.
3. Agents: note what happened for the Owner; nothing here is an agent's step.

## Contain

- Owner: if the R2 credential leaked too, replace it first, so the state can't be read with the old passphrase.
- Owner: rotate the passphrase: every state file is re-encrypted with the new one, and for staging the derived TOTP secret and backup codes are replaced too. For staging, `development/scripts/bootstrap/bootstrap.sh --rotate staging-state` does both, with the read-only state credential, and the steps are in `development/runbooks/secret-rotation.md`. Production's and the shared root's can't be rotated yet (FU-272).

## Recover

- A plan for each root with the new passphrase reports no changes.
- Lost: rebuild the state by importing what exists (the shared root already imports the state buckets), in a PR, and check the plan shows no changes before any apply.

## Tell people

Internal: the state holds infrastructure, not Visitors' data. If a secret in the state (an Access service token, a derived code) was used, follow its own page.

## Follow up

- Where are the passphrases kept, and did that hold? Keep them in your own secret store, never in the repo or a chat.
- File a follow-up for any step that had no command.
