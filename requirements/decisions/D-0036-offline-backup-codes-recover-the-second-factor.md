---
group: "2026-12-06 hardening"
---

### D-36 Offline backup codes recover the second factor [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
Ten single-use backup codes, each 16 base32 characters (80 bits), shown once when generated and kept by Stephen offline (his password manager). Fermata stores only `HMAC-SHA256(pepper, code)` per code in D1, never the codes; nothing about them is in the repo. A backup code may stand in for a TOTP code anywhere one is asked for, including releasing a Pending owner grant and the panic button. Using one marks it spent, sends an immediate Owner alert (never folded into the digest) naming how many remain, and writes `owner_backup_code_used` to the Audit log. Wrong backup codes count toward the same per-Owner lockout as wrong TOTP codes (D-34). Generating a new set needs a valid TOTP or backup code and voids the old set. Losing both the authenticator and all codes is recovered only by Stephen resetting `OWNER_TOTP_SECRET` and the backup set from the Cloudflare account (B9).
*Why:* the authenticator becomes a single point of failure the moment it is the only way in; high-entropy codes make a fast keyed hash enough, so no password-hashing service is needed (D-33).
