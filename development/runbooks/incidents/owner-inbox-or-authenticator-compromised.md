# Runbook: the Owner's inbox or authenticator compromised

The Owner's email inbox receives sign-in links and alerts; his authenticator holds the TOTP secret that confirms Private Scopes, Lockdown and clearing it (D-34, D-36). Losing either to an attacker is the most serious account incident.

## How you notice

- Sign-in links or alerts the Owner didn't ask for, mail rules he didn't make, or mail marked read that he never opened.
- The authenticator device is lost or stolen, or TOTP codes are refused that should work.
- Grants appear in the Audit log that he didn't approve.

## First five minutes

Do these in order. The first two need no authenticator or backup code. Everything that needs one comes later.

1. Owner: turn Lockdown on from the terminal on your Mac, in the repository's folder. Every Grant stops working and nothing new is issued until Lockdown is cleared (D-37).

   ```sh
   development/scripts/lockdown/lockdown.sh on production
   ```

   It worked if the last row it prints says `on`. If it stops, or to see what it needs: [Lockdown from the terminal](../lockdown.md#from-the-terminal).
2. Straight after, from a clean device, secure the inbox: change its password, sign out every session, and check its recovery settings and forwarding rules. Lockdown doesn't protect the inbox.
3. Run the Lockdown command once more. If it says `lockdown turns on and off in turn`, Lockdown is still on, even though the last line says `wrangler refused`. If it prints a new row instead, someone had cleared it, and it is on again now: check the inbox again and carry on with "Contain" below.
4. If both the authenticator and every backup code are gone, recovery is only through the bootstrap reset below, which needs the GitHub and Cloudflare accounts (D-36, D-374).

## Contain

- Owner: before anything that needs an Owner code, secure the Cloudflare and GitHub accounts too, since the inbox can reset them: revoke sessions, re-enrol their second factors, roll API tokens, and read their audit logs ([a leaked Cloudflare or GitHub token](leaked-cloudflare-or-github-token.md)). If this signs your terminal out, sign it in again (`gh` and wrangler): the Lockdown command and the bootstrap reset need both.
- Owner, first choice for the authenticator: **re-enrol the authenticator** on the connections page (`/oauth/grants`, after its code step, under "Authenticator"). First clear the site's data in your usual browser (its cookies and stored data, for that environment's host), so that nothing a taken-over page left there stays. Then do it in a new private window: type `/oauth/grants` on that environment's site by hand and open no other page of the site in it. Press "Set up a new authenticator" with a code from a device you still trust, or a backup code; type the code we then mail you into the field at the top of the same page within 10 minutes (D-441); scan the QR (or type the text) into the new app; then enter the app's next code within 10 minutes. The old secret stops working at once, every other browser signed in to the connections page is signed out (the one you confirmed in stays), and you are emailed at once (D-374, FER-0012, FU-775). If you started with a backup code, the same step replaces your backup set and shows the ten new codes once: the old codes stop working. This works during Lockdown and issues no Grant or token (D-374). Do it once per environment that is affected.
  - If the page says setting up is unavailable, Fermata has no seal key (`OWNER_TOTP_KEY`): nothing changed; use the bootstrap reset below.
  - If the mailed code doesn't come, nothing has changed. Press "Send it again", and see [when the mailed code doesn't arrive](../owner-sign-in.md#when-the-mailed-code-doesnt-arrive); the bootstrap reset below needs no email. If your inbox is what was taken over, whoever reads it sees that code too, so secure the inbox first.
  - If you get an email with a code for a new authenticator or new backup codes and didn't ask for it, someone has used one of your codes. Don't type the code anywhere. Turn Lockdown on, which ends their request. If Lockdown was on already, press "Cancel" on the connections page if you can, and use the bootstrap reset.
  - If you did type such a code, treat both as theirs: use the bootstrap reset, and make a new backup set once its deploy is done. The reset ends a stolen authenticator but **not** stolen backup codes.
  - If you didn't start a re-enrolment and get the email "A new authenticator was set up", someone holds your inbox and a code: turn Lockdown on (if it isn't), then use the bootstrap reset below, because it outranks what they set up. Once its deploy is done, make a new set of backup codes at once (below): if they started with a backup code, their setup replaced your set and they saw the new one, and the reset doesn't touch backup codes.
- Owner, last resort: **the bootstrap reset**, when no trusted code is left, the page is unavailable, or an attacker re-enrolled. Replace the environment's TOTP secret and enrol the new one in your authenticator; the next deploy of that environment puts it, and it outranks any authenticator set up on the Grants page, without touching D1 (D-374). Production's deploy waits for your approval; staging's doesn't. It leaves backup codes alone: once the deploy is done, make a new backup set (below), because a setup someone else began with a backup code replaced your set with one they saw.

  ```sh
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp          # production
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp-staging  # staging
  ```

  Steps and what each run shows: [the bootstrap](../bootstrap.md#rotating).

- Don't delete or replace Fermata's `OWNER_TOTP_KEY` as a recovery step. It only seals the re-enrolled secret, so replacing it doesn't remove an attacker's authenticator: Fermata can no longer read the secret, fails closed and refuses Private scopes until the bootstrap reset (see [secret rotation](../secret-rotation.md#fermatas-owner-totp-seal-key)).
- Owner: make a new set of backup codes on the connections page (`/oauth/grants`, after its code step, under "Backup codes"), in the same kind of new private window: enter a fresh code, then type the code we mail you into the field at the top of the same page within 10 minutes (D-441). The old set stops working once that code is taken, and the Owner is emailed that a set was made. **Always do this after a bootstrap reset**, which leaves backup codes alone. Keep the ten new codes offline; the page shows them once.
- A backup code that was already used, entered again, is refused, counted and emailed at once. Two different backup codes entered within the same second for one Owner sign-in are both spent and release it once: count both as gone.

## Recover

- After Lockdown, Cadence's claim key rotates ([a compromised claim or publish key](compromised-claim-or-publish-key.md)).
- Owner: clear Lockdown, with a fresh code from the new authenticator or [from the terminal](../lockdown.md#from-the-terminal); reconnect your own clients.
- Read the Audit log for `owner_authenticator_asked`, `owner_backup_set_asked`, `owner_inbox_code_failed`, `owner_totp_enrolled`, `owner_sessions_ended` and `owner_backup_set_made` entries you didn't make. An `asked` entry alone means that someone used one of your codes and got no further. If there is any, and you haven't made a new backup set since the reset, make one now.

## Tell people

If an attacker used the Owner's access to read Visitors' data, follow [personal data exposed](personal-data-exposed.md). Otherwise the Owner decides case by case (D-190).

## Follow up

- Review where sign-in links and alerts go, and whether the inbox has its own second factor.
- Record what worked and what didn't in a follow-up, so the next recovery is faster.
