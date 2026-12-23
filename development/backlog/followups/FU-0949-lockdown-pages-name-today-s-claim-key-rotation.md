---
id: FU-949
picked_up_by: "OPS-0001, or a docs fix before it"
status: "open"
---

FU-936's review: the runbooks tell the Owner to rotate Cadence's claim signing key before clearing Lockdown (D-37), but `development/runbooks/lockdown.md` and `development/runbooks/incidents/compromised-claim-or-publish-key.md` give no steps, only a page OPS-0001 has still to write. Production has a way today (D-388, `development/runbooks/deploy.md`): `development/scripts/bootstrap/bootstrap.sh --rotate claims`, then a production run started on `main` and approved. Put those steps on both pages, say that the old key keeps working until that run finishes, and say what to do for staging. OPS-0001 replaces them when its command exists. FU-729 is the other half: Lockdown itself starting the rotation, or the clear saying it hasn't happened.
