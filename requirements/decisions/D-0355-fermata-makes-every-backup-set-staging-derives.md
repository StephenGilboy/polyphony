---
group: "2026-12-13 Offline backup codes (FER-0008)"
---

### D-355 No environment's backup codes come from outside Fermata: staging stops deriving them and the bootstrap stops making them [PROPOSED by FER-0008 PR 5; applies "Fermata makes every set", DECIDED by Stephen 2026-12-13 (card), D-353; amends D-170]
- **Staging** derives only its Owner TOTP secret (and its claims pair, D-328) from its state passphrase. The `derived-backup-codes` kind and its label `polyphony/staging/backup-codes/v1` are gone; a manifest row of that kind is refused as unknown.
- **Production's bootstrap** makes and shows only the Owner TOTP secret. Its output says to make backup codes on Fermata's Grants page once the next production deploy has put that secret.
- **The old secret goes.** `POLYPHONY_OWNER_BACKUP_CODES` leaves the production deploy job, the deploy workflow, the held-back names and the repo settings. Each bootstrap run deletes it from the `production` environment if it is still there, and `--rotate` of it is refused.
- In every environment the Owner makes a set on that environment's Grants page after an Owner code (D-353).
*Why:* one source of backup codes, held only as keyed hashes in Fermata (D-36, D-353), and no second store of them.
*Alternatives:* keep the bootstrap's codes and have the deploy seed Fermata's first set (needs longer codes and a rule for which set wins; Stephen chose Fermata); keep staging's derived codes for the live checks (they never used them, D-170).
