---
group: "2026-12-23 Key and secret rotation (OPS-0001, OPS-0007)"
---

### D-431 Who may rotate what [PROPOSED 2026-12-23 by OPS-0007; amends D-37 and D-47; answers FU-010; reads D-142, D-172, D-363, D-374]
1. **A value GitHub stores is made only by the Owner's bootstrap,** or by the Owner by hand where GitHub can't make it. No job and no Worker may write a GitHub secret or make a Cloudflare token.
2. **A value only Workers hold may be made again by the deploy,** when a merged PR raises its number. Production's waits for the usual approval.
3. **CI puts values in place; it never decides to replace one.** A schedule only warns. The warning is a workflow of its own, so that red means one thing.
4. **After a Lockdown** the claim key's rotation stays the Owner's step, before clearing.
5. **Two values are never replaced alone:** the Subject pepper (D-142) and `OWNER_TOTP_KEY` (D-374).
6. **An OpenTofu state passphrase** is changed by a job the Owner's command prepares. For production and the shared root that job waits for the production approval (D-363).
*Why:* a credential that can make tokens or write secrets is worth more than everything it would keep fresh. The cost is a command every 90 days, with a warning three weeks ahead.
*Alternatives:* CI rolls its own tokens (needs exactly that credential); tokens that never expire (a lost one is good for ever, and D-47 asks for an expiry); the Owner replaces the Workers' own values by hand (each needs a deploy anyway, and a stop halfway breaks the Worker).
