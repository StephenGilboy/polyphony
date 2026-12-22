---
group: "2026-12-22 Backups and restore (OPS-0005)"
---

### D-399 A second copy lives outside Cloudflare, at Backblaze B2 [PROPOSED 2026-12-22 by OPS-0005; B2 chosen by Stephen 2026-12-22; the exception P-4 asks for]
- **What goes there:** the same sealed and signed copies, and the recovery file. Backblaze can't open or forge them, because no key is kept there.
- **Who can write:** the `backup` Worker, with a key for that one bucket that can add files and do nothing else. The bucket's lock keeps each copy for its retention period, so a taken-over Worker can't remove one.
- **Who can read:** a separate key, only in production's approved jobs. The deploy fetches a copy from there when none in Cloudflare is usable (D-398).
- **How long:** no longer than the copies in Cloudflare (D-396).
*Why not Cloudflare (P-4):* a copy in the same account goes when the account does, and a second Cloudflare account under the same login goes with that login.
*Alternatives:* GitHub (the repo is public, and GitHub already holds a key that opens the copies, D-397); nothing outside (losing the Cloudflare account loses everything).
