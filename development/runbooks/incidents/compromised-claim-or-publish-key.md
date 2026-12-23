# Runbook: Cadence's claim signing key or a publish key compromised

Cadence signs every Scope claim it sends a Motif with its Ed25519 claim key (D-25); Tonic's and Fugue's content is signed with publish keys held outside the repo (D-48). Anyone with one of those private keys can forge what it signs.

## How you notice

- A Motif accepts a call Cadence's logs don't show, or a claim carries a key id Cadence doesn't use.
- Tonic or Fugue serves a version nobody published, or a publish run happened that the Owner didn't start.
- The key showed up somewhere it shouldn't: a log, a commit, a CI output (the `secrets` gate step or GitHub secret scanning).

## First five minutes

1. Claim key: turn Lockdown on, which stops every call before it reaches a Motif (D-37). Start with the terminal command, which needs no authenticator or backup code: [Lockdown from the terminal](../lockdown.md#from-the-terminal).
2. Publish key: nothing signed by it is trustworthy until it is rotated. Note the newest version the Owner knows he published.
3. Don't delete the evidence (the commit, the log line); rotate first.

## Contain

- Owner: rotate the claim key: the new public key is added to every Motif's verifying set first, then Cadence switches, then the old key is removed once claims signed with it have expired (D-37). Steps: `development/runbooks/key-rotation.md` (planned: OPS-0001).
- Owner: rotate a publish key: re-sign the current version with a new key and remove the old key id from the verifying keys, which makes every older signature worthless (D-48). The publish command that does this is TON-0003's for Tonic and FUG-0004's for Fugue; until they exist, there is no publish key to rotate (FU-313).

## Recover

- Check that each Motif verifies only the new key id, and that Tonic and Fugue serve the version the Owner published.
- Owner: clear Lockdown ([Lockdown](../lockdown.md)); everyone reconnects.

## Tell people

If forged claims reached a Motif that holds other people's data, follow [personal data exposed](personal-data-exposed.md). If a vulnerability let the key out, it goes in a GitHub security advisory ([a security report](security-report.md)). Otherwise the Owner decides case by case (D-190).

## Follow up

- How did the private key get out? The claim key should exist only in Cadence's Worker secrets, put there by OPS-0001's rotation script without being shown; a publish key only in its content source's GitHub Environments (D-48).
- Add the case to `development/review/abuse-cases.md` and `development/threat-model.md` if it is new.
