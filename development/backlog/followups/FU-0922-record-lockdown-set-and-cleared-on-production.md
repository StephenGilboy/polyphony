---
id: FU-922
picked_up_by: "The Owner; CAD-0005's PR notes"
status: "open"
---

Two of the Owner's steps after CAD-0005's launch have no recorded result (FU-780 reviews, 2026-12-23). If either was already done, its date is enough. The PR that records both sets CAD-0005's `status: done`. The step before them, the Owner's client signing in and calling Tonic, was done on 2026-12-17 (FU-747 came from it).

1. **Backup codes** made on production's Grants page (`/oauth/grants`, "Backup codes") and kept offline (D-355). Do this one first: a code also works for the second step.
2. **Lockdown** set on production and cleared again, both from the Grants page (`development/runbooks/lockdown.md`), with both alert emails arriving. The Grants page is the way this check needs: `production-launch.md` step 5 asks for it, and it is what proves the Owner's codes, the button and the emails on production. `development/scripts/lockdown/lockdown.sh` skips the codes, sends its email only with the hourly run, and is no gentler: no Grant made before a press works again, whichever way it is pressed (D-360).

Before pressing, know that the site is live:
- Every connected client and visitor is cut off, the Owner's own included, and must sign in again after the clear. The public chat and all sign-ins are paused until then.
- One sitting takes three codes, because no code works twice: one to open the Owner's part of the Grants page, one to press, one to clear. Signing in again before the clear takes a fourth. The site stays paused while you wait for the authenticator's next code, so keep a backup code at hand for the clear.
- D-37 rotates Cadence's claim signing key after any Lockdown. For a drill with no key suspected, the Owner says whether to skip it; the staging drill on 2026-12-16 was cleared about a minute after the press. If not skipped, see "Production's claims pair" in `development/runbooks/deploy.md`.

`lockdown.sh` is the way in and out when the Grants page can't be reached, and has no recorded run against a real database. Try it on staging (`on staging`, then `off staging`) before relying on it; that also disconnects staging's clients.
