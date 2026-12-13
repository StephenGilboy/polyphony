---
group: "2026-12-07 Deploy pipeline"
---

### D-171 The production plan is computed before approval, read-only, and applied only if unchanged [PROPOSED 2026-12-07; refines D-47's "applies the saved plan"; extends FU-130(c)'s accepted risk, accepted by Stephen (Q-B); written by INFRA-0004]
The production plan is computed before approval, in a `main`-only `production-plan` environment holding only read-only credentials, with `-lock=false`. The run shows its summary (addresses and actions, never values) and a digest: HMAC-SHA256 over the plan's changes, keyed by an HKDF of production's state passphrase, ignoring refresh-only drift. After approval, production re-plans and applies only when the new digest equals the one shown; otherwise it refuses and asks for a re-run.
*What production and shared state hold,* so the accepted risk is concrete:
- **production, today:** the zone id (a sensitive output) and the zone-facts reads (zone settings, ruleset kinds). The `storage` map is empty.
- **production, as stories land:** D1, KV, R2 and queue names and ids (FU-139); DNS and Email Routing records; Turnstile widgets, including each widget's secret key (OVT-0007); and TON-0003's per-environment KV write token.
- **shared:** the three state buckets' names and settings. No secrets.
- **Never in state:** Cloudflare API tokens, R2 credentials, state passphrases, Worker secrets (peppers, claim keys, TOTP).
So a malicious change merged to `main` could read the Turnstile secrets and the KV write token without an approval. Until required review exists (FU-271), that includes a change the agent account merges itself, with no human review: its write role can merge to `main`. It still couldn't deploy, change production, or sign content (the publish key isn't in state, TON-0003). Each story that adds a secret-bearing resource to production state adds it to this list (FU-271).
*Why:* Stephen approves what he saw, and a saved plan would have to travel as a public artifact.
*Alternatives:* the encrypted plan as a workflow artifact; a second approval click to plan after the first (Stephen declined).
