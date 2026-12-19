# Runbook: the Owner's inbox or authenticator compromised

The Owner's email inbox receives sign-in links and alerts; his authenticator holds the TOTP secret that confirms Private Scopes, Lockdown and clearing it (D-34, D-36). Losing either to an attacker is the most serious account incident.

## How you notice

- Sign-in links or alerts the Owner didn't ask for, mail rules he didn't make, or mail marked read that he never opened.
- The authenticator device is lost or stolen, or TOTP codes are refused that should work.
- Grants appear in the Audit log that he didn't approve.

## First five minutes

1. Turn Lockdown on, with a TOTP or backup code from a device you still trust: every Grant is revoked and nothing new is issued until you clear it (D-37). Steps: [Lockdown](../lockdown.md).
2. From a clean device, secure the inbox: change its password, sign out every session, and check its recovery settings and forwarding rules.
3. If both the authenticator and every backup code are gone, recovery is only through the bootstrap reset below, which needs the GitHub and Cloudflare accounts (D-36, D-374).

## Contain

- Owner, first choice: **re-enrol the authenticator** on the connections page (`/oauth/grants`, after its code step, under "Authenticator"). Press "Set up a new authenticator" with a code from a device you still trust, or a backup code; scan the QR (or type the text) into the new app; then enter the app's next code within 10 minutes. The old secret stops working at once, every other browser signed in to the connections page is signed out (the one you confirmed in stays), and you are emailed at once (D-374, FER-0012, FU-775). If you started with a backup code, the same step replaces your backup set and shows the ten new codes once: the old codes stop working. This works during Lockdown and issues no Grant or token (D-374). Do it once per environment that is affected.
  - If the page says setting up is unavailable, Fermata has no seal key (`OWNER_TOTP_KEY`): nothing changed; use the bootstrap reset below.
  - If you didn't start a re-enrolment and get the email "A new authenticator was set up", someone holds your inbox and a code: turn Lockdown on (if it isn't), then use the bootstrap reset below, because it outranks what they set up. Once its deploy is done, make a new set of backup codes at once (below): if they started with a backup code, their setup replaced your set and they saw the new one, and the reset doesn't touch backup codes.
- Owner, last resort: **the bootstrap reset**, when no trusted code is left, the page is unavailable, or an attacker re-enrolled. Replace the environment's TOTP secret and enrol the new one in your authenticator; the next deploy of that environment puts it, and it outranks any authenticator set up on the Grants page, without touching D1 (D-374). Production's deploy waits for your approval; staging's doesn't. It leaves backup codes alone: once the deploy is done, make a new backup set (below), because a setup someone else began with a backup code replaced your set with one they saw.

  ```sh
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp          # production
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp-staging  # staging
  ```

  Steps and what each run shows: [the bootstrap](../bootstrap.md#rotating).

- Don't delete or replace Fermata's `OWNER_TOTP_KEY` as a recovery step. It only seals the re-enrolled secret, so replacing it doesn't remove an attacker's authenticator: Fermata can no longer read the secret, fails closed and refuses Private scopes until the bootstrap reset (see [secret rotation](../secret-rotation.md#fermatas-owner-totp-seal-key)).
- Owner: make a new set of backup codes on the connections page (`/oauth/grants`, after its code step, under "Backup codes"): the old set stops working at once, and the Owner is emailed that a set was made. Keep the ten new codes offline; the page shows them once.
- A backup code that was already used, entered again, is refused, counted and emailed at once. Two different backup codes entered within the same second for one Owner sign-in are both spent and release it once: count both as gone.

- Owner: secure the Cloudflare and GitHub accounts too, since the inbox can reset them: revoke sessions, re-enrol their second factors, roll API tokens, and read their audit logs ([a leaked Cloudflare or GitHub token](leaked-cloudflare-or-github-token.md)).

## Recover

- After Lockdown, Cadence's claim key rotates ([a compromised claim or publish key](compromised-claim-or-publish-key.md)).
- Owner: clear Lockdown with a fresh code from the new authenticator; reconnect your own clients.
- Read the Audit log for `owner_totp_enrolled`, `owner_sessions_ended` and `owner_backup_set_made` entries you didn't make. If there is one, and you haven't made a new backup set since the reset, make one now.

## Tell people

If an attacker used the Owner's access to read Visitors' data, follow [personal data exposed](personal-data-exposed.md). Otherwise the Owner decides case by case (D-190).

## Follow up

- Review where sign-in links and alerts go, and whether the inbox has its own second factor.
- Record what worked and what didn't in a follow-up, so the next recovery is faster.
