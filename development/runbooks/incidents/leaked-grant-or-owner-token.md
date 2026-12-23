# Runbook: a Grant's token or the Owner's token leaked

An access or refresh token for one Grant (a Visitor's connection), or one of the Owner's, is loose: in a log, a pasted config, a screenshot, a lost device.

## How you notice

- Fermata's Audit log shows calls or Grants the Owner didn't make, from a client he doesn't know.
- The Owner sees a token in a place it shouldn't be, or a device holding an MCP client is lost.
- A Visitor reports that a connection acts on its own.

## First five minutes

1. Owner: if your token may be loose, turn Lockdown on from the terminal on your Mac, in the repository's folder. It needs no authenticator or backup code. Every Grant stops working and Cadence refuses every call until you clear it (D-37). An Owner token alone can't clear it.

   ```sh
   development/scripts/lockdown/lockdown.sh on production
   ```

   If it stops, or to see what it doesn't cover: [Lockdown from the terminal](../lockdown.md#from-the-terminal).
2. If only one Visitor's token is loose, revoking that Grant is enough; the Visitor reconnects.
3. Write down the time and what is known.

## Contain

- Owner: Lockdown, or revoke the one Grant, as above. A revoked Grant fails on its next call (D-09).
- Owner: if production's Owner TOTP secret may be exposed too, replace it and re-enrol in the authenticator; the next production deploy puts it. If backup codes may be exposed, make a new set on the Grants page (`/oauth/grants`, under "Backup codes"): the old set stops working at once.

  ```sh
  development/scripts/bootstrap/bootstrap.sh --rotate owner-totp
  ```

- After a Lockdown, Cadence's claim signing key rotates at once (D-37): see [a compromised claim or publish key](compromised-claim-or-publish-key.md).

## Recover

- Wait a minute after the revoke or the Lockdown before you judge what changed or restore any data: new calls are refused at once, but a change that had already started can take about 30 seconds from its start to finish (D-404).
- Read the Audit log for what the token did while it was loose. Undo what it changed; restoring data from a backup is in [restoring data](../restore.md).
- Owner: clear Lockdown once the key is rotated ([Lockdown](../lockdown.md)); everyone reconnects.

## Tell people

A Visitor whose own token leaked is told by the Owner. If other people's data was read or changed, follow [personal data exposed](personal-data-exposed.md). Otherwise the Owner decides case by case (D-190).

## Follow up

- Where did the token leak from? If Polyphony logged or showed it, that is a vulnerability: file it privately ([a security report](security-report.md)).
- Add the case to `development/review/abuse-cases.md` if it is new.
