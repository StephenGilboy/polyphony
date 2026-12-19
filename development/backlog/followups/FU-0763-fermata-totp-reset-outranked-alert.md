---
id: FU-763
status: "open"
---

FER-0012 (PR 2c, plan review suggestion): when the bootstrap reset outranks a Live Authenticator enrolment (D-374 rule 4: `OWNER_TOTP_SECRET` changed, so the row's `replaces_fp` no longer matches), Fermata switches back to the deploy secret silently. Add a one-time `totp_reset_outranked` alert, emailed at once like `totp_enrolled` (in `BACKUP_KINDS`), and an Audit entry, the first time `ownerTotpKeyFor` (`edge/workers/fermata/src/shell/owner_grant/totp.ts`) sees a stale-fingerprint Live row; "first time" kept in D1 (for example a `outranked_at` column set once by trigger, or a row in the alert table), never in memory, so a restart doesn't mail again. Test: a Live row, a changed deploy secret, two Owner code checks: one email, one Audit entry. Not tagged `release: FER-0012`: the reset is something the Owner runs himself (`bootstrap.sh --rotate owner-totp`), so he already knows the stored secret stopped working, and the switch itself is correct without the alert; the alert matters only if someone else ran the bootstrap, which needs his GitHub and Cloudflare accounts (B8, B9).
