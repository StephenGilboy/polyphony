---
group: "2026-12-22 Backups and restore (OPS-0005)"
---

### D-437 Recovery keys are post-quantum hybrid keys [PROPOSED 2026-12-23 by OPS-0010; amends D-397]
1. **The kind.** Both of an environment's recovery keys are age's hybrid keys: ML-KEM-768 together with X25519. A copy stays closed unless both are broken.
2. **No mix.** A recipient of the older kind (X25519 alone) is refused by the deploy and by every Worker that seals, alone or beside a new one, because a copy sealed to both kinds is only as strong as the older one.
3. **Replaced once, before production's first copy.** The bootstrap replaces the older keys of staging and production, and the signing root that follows from the Owner's. OPS-0005 PR 4, which starts production's copies, removes that replacement, and a revert of PR 4 doesn't bring it back.
4. **Copies made before.** What was signed under the older root isn't accepted afterwards, so no restore uses it; for this one change that replaces D-397's point 4. Those copies still open by hand with the Owner's older key. He keeps staging's until the last copy it opens has gone, 90 days at most. Production's opens nothing and can go at once.
*Why:* a copy can be taken today and opened years later, so what seals it has to outlast it. No attack on X25519 is published; this is cheap prevention, and cheapest while production has no copies.
*Cost:* the Owner runs the bootstrap once more and saves two new keys, deploys are refused from that run until the merge, and staging has no usable copy until its next nightly run.
*Alternatives:* change at the first rotation (copies already made stay sealed the older way); accept both kinds for a while (a mixed copy is as weak as the older key); ML-KEM-1024 (age's own format doesn't have it, and leaving the format loses the standard tool).
