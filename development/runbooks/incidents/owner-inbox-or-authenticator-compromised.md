# Runbook: the Owner's inbox or authenticator compromised

The Owner's email inbox receives sign-in links and alerts; his authenticator holds the TOTP secret that confirms Private Scopes, Lockdown and clearing it (D-34, D-36). Losing either to an attacker is the most serious account incident.

## How you notice

- Sign-in links or alerts the Owner didn't ask for, mail rules he didn't make, or mail marked read that he never opened.
- The authenticator device is lost or stolen, or TOTP codes are refused that should work.
- Grants appear in the Audit log that he didn't approve.

## First five minutes

1. Turn Lockdown on, with a TOTP or backup code from a device you still trust: every Grant is revoked and nothing new is issued until you clear it (D-37). Steps: `development/runbooks/lockdown.md` (planned: FER-0009).
2. From a clean device, secure the inbox: change its password, sign out every session, and check its recovery settings and forwarding rules.
3. If both the authenticator and every backup code are gone, recovery is only through the Cloudflare account (D-36).

## Contain

- Owner: replace production's TOTP secret and backup codes, then enrol the new secret in the authenticator and keep the codes offline. The next production deploy puts them.

  ```sh
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp
  ```

- Owner: make a new set of backup codes on the connections page (`/oauth/grants`, after its code step, under "Backup codes"): the old set stops working at once, and the Owner is emailed that a set was made. Keep the ten new codes offline; the page shows them once.
- A backup code that was already used, entered again, is refused, counted and emailed at once. Two different backup codes entered within the same second for one Owner sign-in are both spent and release it once: count both as gone.

- Owner: secure the Cloudflare and GitHub accounts too, since the inbox can reset them: revoke sessions, re-enrol their second factors, roll API tokens, and read their audit logs ([a leaked Cloudflare or GitHub token](leaked-cloudflare-or-github-token.md)).

## Recover

- After Lockdown, Cadence's claim key rotates ([a compromised claim or publish key](compromised-claim-or-publish-key.md)).
- Owner: clear Lockdown with a fresh code from the new enrolment; reconnect your own clients.

## Tell people

If an attacker used the Owner's access to read Visitors' data, follow [personal data exposed](personal-data-exposed.md). Otherwise the Owner decides case by case (D-190).

## Follow up

- Review where sign-in links and alerts go, and whether the inbox has its own second factor.
- Record what worked and what didn't in a follow-up, so the next recovery is faster.
