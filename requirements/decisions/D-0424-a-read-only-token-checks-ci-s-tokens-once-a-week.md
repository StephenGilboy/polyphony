---
group: "2026-12-23 Token checks (INFRA-0009)"
---

### D-424 A read-only token checks CI's Cloudflare tokens once a week [PROPOSED 2026-12-23 by INFRA-0009; amends D-47]
1. **One more CI credential.** `polyphony-token-reader` may read API tokens and do nothing else. The bootstrap makes it, for 90 days, and stores it only in the `drift` environment. One job of `drift.yml` gets it, with no OpenTofu in it.
2. **What it does.** Once a week it compares each of the bootstrap's tokens, itself included, with its spec, and fails if one differs. The public log names only tokens the code knows, and never an id, a resource, a date or part of a value.
3. **What it doesn't do.** CI still can't make, change or replace a token. A finding names the command the Owner runs.
*Cost, for Stephen to accept by merging:* someone who got this token could learn, for **every Cloudflare token he has, those for his other accounts included**: its name, permissions, last use, address filter and id, the accounts, zones and buckets it reaches, and the first and last few characters of its value. Never a whole value. The reach beyond this project's account is what is new; within it, the `drift` environment already holds more.
*Why:* a token that lost a permission fails only at the next deploy, for production at a release. One that gained a permission is never noticed today.
*Alternatives:* only a command the Owner runs (`--check-tokens`, built either way; nobody looks in between); the same permission on drift's existing token (OpenTofu's providers would hold it); account-owned tokens (they don't support Turnstile, which the deploy tokens need).
